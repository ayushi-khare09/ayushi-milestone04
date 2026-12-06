import { useMemo } from 'react'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, Radar, PieChart, Pie, Cell } from 'recharts'
import type { ProjectSummary } from '../hooks/useProjectSummaries'

export function ProjectAnalytics({ projects }: { projects: ProjectSummary[] }) {
  const withPlans = projects.filter(project => project.milestonesTotal > 0)
  const done = withPlans.reduce((sum, project) => sum + project.milestonesDone, 0)
  const total = withPlans.reduce((sum, project) => sum + project.milestonesTotal, 0)
  const percent = total ? Math.round(done / total * 100) : 0
  const score = useMemo(() => {
    const values = withPlans.map(project => project.feasibilityScore).filter((value): value is number => value !== undefined)
    return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null
  }, [withPlans])
  const weekly = withPlans.flatMap(project => project.milestones.map(milestone => milestone.status === 'done')).slice(-8)
  const lineData = weekly.map((complete, index) => ({ week: `W${index + 1}`, completed: complete ? 1 : 0 }))
  const radarData = withPlans.length ? [
    { skill: 'Feasibility', value: score ?? 0 },
    { skill: 'Progress', value: percent },
    { skill: 'Milestones', value: total ? Math.round(done / total * 100) : 0 },
    { skill: 'Scope', value: withPlans.filter(project => project.milestonesTotal > 0).length ? 100 : 0 },
  ] : []

  return (
    <section className="panel analytics-panel" aria-labelledby="analytics-title">
      <div className="panel-head"><h2 id="analytics-title">Progress analytics</h2><span className="analytics-live"><i /> Live project data</span></div>
      {total === 0 ? <p className="panel-empty">No milestone data is available yet. Analytics appear after an idea has been analysed.</p> : (
        <div className="analytics-grid advanced-analytics-grid">
          <div className="analytics-donut recharts-donut">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={[{ name: 'Done', value: done }, { name: 'Remaining', value: total - done }]} dataKey="value" innerRadius={38} outerRadius={54} startAngle={90} endAngle={-270} paddingAngle={2} stroke="none">
                  <Cell fill="var(--accent)" /><Cell fill="var(--muted-bg)" />
                </Pie>
                <Tooltip formatter={(value) => [`${value} milestones`, '']} />
              </PieChart>
            </ResponsiveContainer>
            <div><strong>{percent}%</strong><span>completed</span></div>
          </div>
          <div className="analytics-line">
            <span>Recent milestone trend</span>
            <ResponsiveContainer width="100%" height={110}>
              <LineChart data={lineData} margin={{ top: 8, right: 8, bottom: 0, left: -24 }}>
                <XAxis dataKey="week" tick={{ fill: 'var(--text-3)', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, 1]} ticks={[0, 1]} tick={{ fill: 'var(--text-3)', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(value) => [value === 1 ? 'Completed' : 'Pending', 'Status']} />
                <Line type="monotone" dataKey="completed" stroke="var(--accent)" strokeWidth={3} dot={{ r: 4, fill: 'var(--accent)' }} activeDot={{ r: 6 }} isAnimationActive />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="analytics-radar">
            <span>Project readiness</span>
            <ResponsiveContainer width="100%" height={150}>
              <RadarChart data={radarData} outerRadius="72%">
                <PolarGrid stroke="var(--border-strong)" />
                <PolarAngleAxis dataKey="skill" tick={{ fill: 'var(--text-2)', fontSize: 10 }} />
                <Radar dataKey="value" stroke="var(--accent)" fill="var(--accent)" fillOpacity={0.22} isAnimationActive />
                <Tooltip />
              </RadarChart>
            </ResponsiveContainer>
          </div>
          <div className="analytics-facts"><b>{done}</b><span>done</span><b>{total - done}</b><span>remaining</span><b>{score ?? '–'}</b><span>avg health</span></div>
        </div>
      )}
    </section>
  )
}
