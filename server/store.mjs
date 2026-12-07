import { DatabaseSync } from 'node:sqlite'
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { mkdirSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scrypt = promisify(scryptCb)
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const configuredDbPath = process.env.DB_PATH ?? 'server/data/projectmentor.sqlite'
export const databasePath = isAbsolute(configuredDbPath) ? configuredDbPath : resolve(projectRoot, configuredDbPath)
mkdirSync(dirname(databasePath), { recursive: true })
export const db = new DatabaseSync(databasePath)

db.exec(`PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'student' CHECK(role IN ('student','faculty')));
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, data TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, status TEXT NOT NULL, data TEXT NOT NULL, cancel_requested INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS milestone_progress(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, week INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('planned','in-progress','half-done','done')), updated_at TEXT NOT NULL, PRIMARY KEY(project_id,week));
CREATE TABLE IF NOT EXISTS mentor_messages(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK(role IN ('student','mentor')), text TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('synopsis','methodology','progress','final')), content TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mentor_summaries(project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, data TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS faculty_profiles(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, specializations TEXT NOT NULL DEFAULT '[]', capacity INTEGER NOT NULL DEFAULT 15);
CREATE TABLE IF NOT EXISTS project_mentors(project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, faculty_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, method TEXT NOT NULL CHECK(method IN ('auto','manual')), assigned_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS faculty_notes(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, faculty_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, text TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_projects_student ON projects(student_id);
CREATE INDEX IF NOT EXISTS ix_runs_project ON runs(project_id);
CREATE INDEX IF NOT EXISTS ix_mentor_messages_project ON mentor_messages(project_id, created_at);
CREATE INDEX IF NOT EXISTS ix_reports_project ON reports(project_id, created_at);`)

const reportsSchema = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='reports'").get()?.sql ?? ''
if (!reportsSchema.includes("'methodology'")) {
  db.exec(`PRAGMA foreign_keys=OFF;
    BEGIN IMMEDIATE;
    CREATE TABLE reports_v2(
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('synopsis','methodology','progress','final')),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    INSERT INTO reports_v2(id,project_id,kind,content,created_at)
      SELECT id,project_id,kind,content,created_at FROM reports;
    DROP TABLE reports;
    ALTER TABLE reports_v2 RENAME TO reports;
    CREATE INDEX IF NOT EXISTS ix_reports_project ON reports(project_id, created_at);
    COMMIT;
    PRAGMA foreign_keys=ON;`)
}

// Databases created before faculty accounts existed get the role column; every old account is a student.
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name)
if (!userColumns.includes('role')) db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'student' CHECK(role IN ('student','faculty'))")

// Databases from before departments existed get the column; old faculty ask to set it on their dashboard.
const facultyColumns = db.prepare('PRAGMA table_info(faculty_profiles)').all().map((column) => column.name)
if (!facultyColumns.includes('department')) db.exec("ALTER TABLE faculty_profiles ADD COLUMN department TEXT NOT NULL DEFAULT ''")

const now = () => new Date().toISOString()
const id = (prefix) => `${prefix}_${randomBytes(16).toString('hex')}`
const tokenSecret = process.env.JWT_SECRET
if (!tokenSecret) throw new Error('Set JWT_SECRET in the backend .env before starting the server.')
const secret = tokenSecret
const b64 = (value) => Buffer.from(value).toString('base64url')

async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const derived = await scrypt(password, salt, 64)
  return `${salt}:${Buffer.from(derived).toString('hex')}`
}
async function verifyPassword(password, stored) {
  const [salt, digest] = stored.split(':')
  const candidate = Buffer.from((await hashPassword(password, salt)).split(':')[1], 'hex')
  const expected = Buffer.from(digest, 'hex')
  return candidate.length === expected.length && timingSafeEqual(candidate, expected)
}

export async function register({ name, email, password, role = 'student' }) {
  const normalized = email.trim().toLowerCase()
  const user = { id: id('usr'), name: name.trim(), email: normalized, createdAt: now(), role }
  try { db.prepare('INSERT INTO users(id, name, email, password_hash, created_at, role) VALUES (?, ?, ?, ?, ?, ?)').run(user.id, user.name, user.email, await hashPassword(password), user.createdAt, user.role) }
  catch (error) { if (String(error).includes('UNIQUE')) throw Object.assign(new Error('An account with this email already exists.'), { status: 409 }); throw error }
  return createSession(user)
}

export async function login({ email, password }) {
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email.trim().toLowerCase())
  if (!row || !(await verifyPassword(password, row.password_hash))) throw Object.assign(new Error('Email or password is incorrect.'), { status: 401 })
  return createSession({ id: row.id, name: row.name, email: row.email, createdAt: row.created_at, role: row.role })
}

function createSession(user) {
  const sessionId = id('ses')
  const exp = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sessionId, user.id, exp)
  const header = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = b64(JSON.stringify({ sub: user.id, sid: sessionId, exp }))
  const unsigned = `${header}.${payload}`
  const signature = createHmac('sha256', secret).update(unsigned).digest('base64url')
  return { user, token: `${unsigned}.${signature}` }
}

export function authenticate(request) {
  const token = request.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]
  if (!token) throw Object.assign(new Error('Please sign in to continue.'), { status: 401 })
  try {
    const [header, payload, signature] = token.split('.')
    const unsigned = `${header}.${payload}`
    const expected = createHmac('sha256', secret).update(unsigned).digest()
    const actual = Buffer.from(signature, 'base64url')
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error('signature')
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
    const session = db.prepare('SELECT * FROM sessions WHERE id=? AND user_id=?').get(claims.sid, claims.sub)
    const user = db.prepare('SELECT id,name,email,created_at AS createdAt,role FROM users WHERE id=?').get(claims.sub)
    if (!session || !user || session.expires_at < Date.now() / 1000 || claims.exp < Date.now() / 1000) throw new Error('expired')
    return user
  } catch { throw Object.assign(new Error('Your session is invalid or expired. Please sign in again.'), { status: 401 }) }
}

export function logout(request) {
  const token = request.headers.authorization?.match(/^Bearer (.+)$/i)?.[1]
  if (token) { try { const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()); db.prepare('DELETE FROM sessions WHERE id=?').run(claims.sid) } catch {} }
}

export function saveProfile(user, data) {
  const prior = db.prepare('SELECT id,data FROM profiles WHERE user_id=?').get(user.id)
  const profile = { ...data, id: prior?.id ?? id('stu'), userId: user.id, createdAt: prior ? JSON.parse(prior.data).createdAt : now(), updatedAt: now() }
  db.prepare('INSERT INTO profiles(id,user_id,data) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(profile.id, user.id, JSON.stringify(profile))
  return profile
}
export function getProfile(user) { const row = db.prepare('SELECT data FROM profiles WHERE user_id=?').get(user.id); return row ? JSON.parse(row.data) : null }
export function ownsProfile(user, studentId) { return db.prepare('SELECT id FROM profiles WHERE id=? AND user_id=?').get(studentId, user.id) }
export function createProject(data) { const project = { ...data, id: id('prj'), createdAt: now() }; db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(project.id, project.studentId, JSON.stringify(project), project.createdAt); return project }
export function getProject(user, projectId) { const row = db.prepare('SELECT p.data FROM projects p JOIN profiles s ON s.id=p.student_id WHERE p.id=? AND s.user_id=?').get(projectId,user.id); return row ? JSON.parse(row.data) : null }
/** The student's own project with the name of its faculty mentor, for the project page. */
export function getProjectWithMentor(user, projectId) { const project = getProject(user, projectId); return project ? { ...project, mentorName: getMentor(projectId)?.name ?? null } : null }
export function getMilestoneProgress(user, projectId) {
  return db.prepare('SELECT mp.week,mp.status,mp.updated_at AS updatedAt FROM milestone_progress mp JOIN projects p ON p.id=mp.project_id JOIN profiles s ON s.id=p.student_id WHERE mp.project_id=? AND s.user_id=? ORDER BY mp.week').all(projectId,user.id)
}
export function setMilestoneProgress(user, projectId, week, status) {
  db.prepare(`INSERT INTO milestone_progress(project_id,week,status,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(project_id,week) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at`).run(projectId,week,status,now())
  return { week, status, updatedAt: now() }
}
export function setLatestRun(projectId, runId) { const row=db.prepare('SELECT data FROM projects WHERE id=?').get(projectId); if(row){const project=JSON.parse(row.data);project.latestRunId=runId;db.prepare('UPDATE projects SET data=? WHERE id=?').run(JSON.stringify(project),projectId)} }
export function listProjects(user, studentId) { return db.prepare('SELECT p.data FROM projects p JOIN profiles s ON s.id=p.student_id WHERE s.user_id=? AND s.id=? ORDER BY p.created_at DESC').all(user.id,studentId).map(row=>JSON.parse(row.data)) }
export function saveRun(run) { db.prepare('INSERT INTO runs(id,project_id,status,data,created_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,data=excluded.data').run(run.id,run.projectId,run.status,JSON.stringify(run),run.createdAt); }
export function getRun(user, runId) { const row=db.prepare('SELECT r.data FROM runs r JOIN projects p ON p.id=r.project_id JOIN profiles s ON s.id=p.student_id WHERE r.id=? AND s.user_id=?').get(runId,user.id); return row?JSON.parse(row.data):null }
export function requestCancel(user, runId) { return db.prepare('UPDATE runs SET cancel_requested=1 WHERE id=? AND project_id IN (SELECT p.id FROM projects p JOIN profiles s ON s.id=p.student_id WHERE s.user_id=?) AND status IN (\'queued\',\'running\')').run(runId,user.id).changes>0 }
export function isCancelled(runId) { return Boolean(db.prepare('SELECT cancel_requested FROM runs WHERE id=?').get(runId)?.cancel_requested) }
export function deleteProject(user, projectId) { return db.prepare('DELETE FROM projects WHERE id=? AND student_id IN (SELECT id FROM profiles WHERE user_id=?)').run(projectId,user.id).changes>0 }

export function saveMentorMessage(user, projectId, role, text) {
  const project = getProject(user, projectId)
  if (!project) throw Object.assign(new Error('Project not found.'), { status: 404 })
  const message = { id: id('msg'), projectId, role, text, createdAt: now() }
  db.prepare('INSERT INTO mentor_messages(id, project_id, role, text, created_at) VALUES(?, ?, ?, ?, ?)')
    .run(message.id, message.projectId, message.role, message.text, message.createdAt)
  return message
}

export function saveFacultyMentorMessage(projectId, text) {
  if (!db.prepare('SELECT id FROM projects WHERE id=?').get(projectId)) throw Object.assign(new Error('Project not found.'), { status: 404 })
  const message = { id: id('msg'), projectId, role: 'mentor', text, createdAt: now() }
  db.prepare('INSERT INTO mentor_messages(id, project_id, role, text, created_at) VALUES(?, ?, ?, ?, ?)')
    .run(message.id, message.projectId, message.role, message.text, message.createdAt)
  return message
}

export function getMentorMessages(user, projectId) {
  const project = getProject(user, projectId)
  if (!project) throw Object.assign(new Error('Project not found.'), { status: 404 })
  return db.prepare('SELECT id, project_id AS projectId, role, text, created_at AS createdAt FROM mentor_messages WHERE project_id = ? ORDER BY created_at ASC')
    .all(projectId)
}

export function saveReport(user, projectId, kind, content) {
  const project = getProject(user, projectId)
  if (!project) throw Object.assign(new Error('Project not found.'), { status: 404 })
  const report = { id: id('rep'), projectId, kind, content, createdAt: now() }
  db.prepare('INSERT INTO reports(id, project_id, kind, content, created_at) VALUES(?, ?, ?, ?, ?)')
    .run(report.id, report.projectId, report.kind, report.content, report.createdAt)
  return report
}

export function listReports(user, projectId) {
  const project = getProject(user, projectId)
  if (!project) throw Object.assign(new Error('Project not found.'), { status: 404 })
  return db.prepare('SELECT id, project_id AS projectId, kind, content, created_at AS createdAt FROM reports WHERE project_id = ? ORDER BY created_at DESC')
    .all(projectId)
}

export function listFacultyReports(projectId) {
  if (!db.prepare('SELECT id FROM projects WHERE id=?').get(projectId)) throw Object.assign(new Error('Project not found.'), { status: 404 })
  return db.prepare('SELECT id, project_id AS projectId, kind, content, created_at AS createdAt FROM reports WHERE project_id = ? ORDER BY created_at DESC')
    .all(projectId)
}

export function getReport(user, reportId) {
  const row = db.prepare(`SELECT r.id, r.project_id AS projectId, r.kind, r.content, r.created_at AS createdAt
    FROM reports r
    JOIN projects p ON p.id = r.project_id
    JOIN profiles s ON s.id = p.student_id
    WHERE r.id = ? AND s.user_id = ?`).get(reportId, user.id)
  return row ?? null
}

// ── Faculty monitoring: read-only views across every student. Callers must check the faculty role first. ──
const parse = (row) => (row ? JSON.parse(row.data) : null)

function facultyProjectRow(row) {
  const project = JSON.parse(row.data)
  const run = project.latestRunId ? parse(db.prepare('SELECT data FROM runs WHERE id=?').get(project.latestRunId)) : null
  const progress = db.prepare('SELECT week,status,updated_at AS updatedAt FROM milestone_progress WHERE project_id=? ORDER BY week').all(project.id)
  const lastMessage = db.prepare("SELECT created_at AS createdAt FROM mentor_messages WHERE project_id=? AND role='student' ORDER BY created_at DESC LIMIT 1").get(project.id)
  const lastCheckIn = db.prepare("SELECT created_at AS createdAt FROM mentor_messages WHERE project_id=? AND role='student' AND text LIKE 'Weekly check-in%' ORDER BY created_at DESC LIMIT 1").get(project.id)
  const profile = JSON.parse(row.profile)
  return {
    project,
    student: { id: profile.id, name: row.name || profile.name, email: row.email, rollNumber: profile.rollNumber ?? null, course: profile.course, year: profile.year, weeklyHours: profile.weeklyHours },
    run,
    progress,
    lastMessageAt: lastMessage?.createdAt ?? null,
    lastCheckInAt: lastCheckIn?.createdAt ?? null,
    summary: getMentorSummary(project.id),
    mentor: getMentor(project.id),
  }
}

const FACULTY_PROJECTS = `SELECT p.data, s.data AS profile, u.name, u.email FROM projects p
  JOIN profiles s ON s.id = p.student_id JOIN users u ON u.id = s.user_id`

export function listAllProjects() {
  return db.prepare(`${FACULTY_PROJECTS} ORDER BY p.created_at DESC`).all().map(facultyProjectRow)
}

export function getAnyProject(projectId) {
  const row = db.prepare(`${FACULTY_PROJECTS} WHERE p.id = ?`).get(projectId)
  if (!row) return null
  const detail = facultyProjectRow(row)
  detail.checkIns = db.prepare("SELECT id, project_id AS projectId, role, text, created_at AS createdAt FROM mentor_messages WHERE project_id=? AND role='student' AND text LIKE 'Weekly check-in%' ORDER BY created_at DESC LIMIT 8").all(projectId)
  detail.notes = listFacultyNotes(projectId)
  detail.recentMessages = db.prepare('SELECT id, project_id AS projectId, role, text, created_at AS createdAt FROM mentor_messages WHERE project_id=? ORDER BY created_at DESC LIMIT 12').all(projectId).reverse()
  return detail
}

export function getMentorSummary(projectId) {
  return parse(db.prepare('SELECT data FROM mentor_summaries WHERE project_id=?').get(projectId))
}

export function saveMentorSummary(projectId, summary) {
  const stored = { ...summary, projectId, createdAt: now() }
  db.prepare('INSERT INTO mentor_summaries(project_id,data,created_at) VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET data=excluded.data,created_at=excluded.created_at')
    .run(projectId, JSON.stringify(stored), stored.createdAt)
  return stored
}

// ── Faculty feedback: short notes a faculty member writes on a project; the student reads them. ──
export function listFacultyNotes(projectId) {
  return db.prepare('SELECT n.id, n.project_id AS projectId, n.faculty_id AS authorId, u.name AS authorName, n.text, n.created_at AS createdAt FROM faculty_notes n JOIN users u ON u.id = n.faculty_id WHERE n.project_id=? ORDER BY n.created_at DESC, n.rowid DESC').all(projectId)
}

export function addFacultyNote(projectId, faculty, text) {
  const note = { id: id('note'), projectId, authorId: faculty.id, authorName: faculty.name, text, createdAt: now() }
  db.prepare('INSERT INTO faculty_notes(id,project_id,faculty_id,text,created_at) VALUES(?,?,?,?,?)').run(note.id, projectId, faculty.id, text, note.createdAt)
  return note
}

/** Only the faculty member who wrote a note can delete it. */
export function deleteFacultyNote(projectId, noteId, facultyId) {
  return db.prepare('DELETE FROM faculty_notes WHERE id=? AND project_id=? AND faculty_id=?').run(noteId, projectId, facultyId).changes > 0
}

// ── Faculty mentors: each project gets one faculty mentor, matched by specialization with an equal load. ──
// The same rules as pickMentor() in src/lib/mentorAssignment.ts.
export const DEFAULT_CAPACITY = 15

export function facultyMembers() {
  return db.prepare(`SELECT u.id, u.name, u.created_at AS createdAt, COALESCE(f.specializations,'[]') AS specializations, COALESCE(f.capacity,${DEFAULT_CAPACITY}) AS capacity, COALESCE(f.department,'') AS department,
    (SELECT COUNT(*) FROM project_mentors m WHERE m.faculty_id=u.id) AS load
    FROM users u LEFT JOIN faculty_profiles f ON f.user_id=u.id WHERE u.role='faculty' ORDER BY u.created_at`).all()
    .map(row => ({ id: row.id, name: row.name, createdAt: row.createdAt, specializations: JSON.parse(row.specializations), capacity: Number(row.capacity), department: row.department, load: Number(row.load) }))
}

export function getFacultyProfile(userId) {
  return facultyMembers().find(member => member.id === userId) ?? null
}

export function saveFacultyProfile(userId, { specializations, capacity = DEFAULT_CAPACITY, department = '' }) {
  db.prepare('INSERT INTO faculty_profiles(user_id,specializations,capacity,department) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET specializations=excluded.specializations,capacity=excluded.capacity,department=excluded.department')
    .run(userId, JSON.stringify(specializations), capacity, department)
  return getFacultyProfile(userId)
}

const normalDepartment = (value) => String(value ?? '').trim().toLowerCase()
const sameDepartment = (a, b) => normalDepartment(a) !== '' && normalDepartment(a) === normalDepartment(b)

/** Same rule as pickMentor() in the frontend: same department + area, then same department. Nobody fits: null. */
export function pickMentor(faculty, domain, department) {
  const open = faculty.filter(item => item.load < item.capacity)
  const area = (item) => item.specializations.includes(domain)
  const home = open.filter(item => sameDepartment(item.department, department))
  const pool = [home.filter(area), home].find(group => group.length) ?? []
  if (!pool.length) return null
  return pool.reduce((best, item) => item.load < best.load || (item.load === best.load && item.createdAt < best.createdAt) ? item : best)
}

export function getMentor(projectId) {
  return db.prepare('SELECT u.id, u.name FROM project_mentors m JOIN users u ON u.id=m.faculty_id WHERE m.project_id=?').get(projectId) ?? null
}

export function setMentor(projectId, facultyId, method = 'manual') {
  db.prepare('INSERT INTO project_mentors(project_id,faculty_id,method,assigned_at) VALUES(?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET faculty_id=excluded.faculty_id,method=excluded.method,assigned_at=excluded.assigned_at')
    .run(projectId, facultyId, method, now())
  return getMentor(projectId)
}

/** Gives a project without a mentor to the best faculty member. Returns the mentor, or null when there is no faculty. */
export function assignMentor(project) {
  const current = getMentor(project.id)
  if (current) return current
  const row = db.prepare('SELECT data FROM profiles WHERE id=?').get(project.studentId)
  const profile = row ? JSON.parse(row.data) : null
  const mentor = pickMentor(facultyMembers(), project.domain, profile?.branch || profile?.course)
  return mentor ? setMentor(project.id, mentor.id, 'auto') : null
}

/** Assigns every project that has no mentor yet, oldest first (for example after a faculty member signs up). */
export function assignUnassigned() {
  const rows = db.prepare('SELECT p.data FROM projects p LEFT JOIN project_mentors m ON m.project_id=p.id WHERE m.project_id IS NULL ORDER BY p.created_at').all()
  let assigned = 0
  for (const row of rows) if (assignMentor(JSON.parse(row.data))) assigned += 1
  return assigned
}

export function close() {
  db.close()
}