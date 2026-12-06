import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowDownToLine, Bookmark, BookmarkCheck, CircleAlert, ExternalLink, Layers3, LoaderCircle, Network, Plus, Search, Sparkles, ZoomIn, ZoomOut } from 'lucide-react'
import { api } from '../services/api'
import { errorMessage } from '../components/ui'
import type { GalleryImage, PipelineRun, ProjectIdea, WorkspaceResult, YouTubeVideo } from '../types/models'

type StudioTab = 'visualize' | 'learn'

export default function Workspace() {
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState<StudioTab>(params.get('tab') === 'learn' ? 'learn' : 'visualize')
  const [projects, setProjects] = useState<ProjectIdea[]>([])
  const [projectId, setProjectId] = useState(params.get('project') ?? '')
  const [run, setRun] = useState<PipelineRun | null>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState('')
  const [workspace, setWorkspace] = useState<WorkspaceResult | null>(null)
  const project = projects.find(item => item.id === projectId) ?? projects[0] ?? null

  useEffect(() => {
    let cancelled = false
    api.listProjects().then(list => {
      if (cancelled) return
      setProjects(list)
      setProjectId(current => list.find(item => item.id === current)?.id ?? list.find(item => item.id === params.get('project'))?.id ?? list[0]?.id ?? '')
    }).catch(e => { if (!cancelled) setError(errorMessage(e)) }).finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    setRun(null)
    if (!project) return () => { cancelled = true }
    setDetailLoading(true)
    const promise = project.latestRunId ? api.getPipelineRun(project.latestRunId) : Promise.resolve(null)
    promise.then(value => { if (!cancelled) setRun(value) }).catch(e => { if (!cancelled) setError(errorMessage(e)) }).finally(() => { if (!cancelled) setDetailLoading(false) })
    return () => { cancelled = true }
  }, [project?.id])
  useEffect(() => {
    let cancelled = false
    setWorkspace(null)
    if (!project?.latestRunId || !run?.results) return () => { cancelled = true }
    api.generateWorkspace(project.id).then(value => { if (!cancelled) setWorkspace(value) }).catch(() => { if (!cancelled) setWorkspace(null) })
    return () => { cancelled = true }
  }, [project?.id, run?.id])

  const changeTab = (next: StudioTab) => {
    setTab(next)
    setParams(current => { const copy = new URLSearchParams(current); copy.set('tab', next); return copy })
  }
  if (loading) return <p className="page-loading"><LoaderCircle className="spin" size={18} /> Loading workspace…</p>
  if (!project) return <section className="workspace-empty panel"><Network size={24} /><h1>Start with a project idea</h1><p>Visualization and learning recommendations appear after you create a project.</p><a className="button button-primary" href="/create">Share an idea</a></section>

  return (
    <section className="workspace-page">
      <header className="workspace-head">
        <div><span className="muted-label"><Sparkles size={13} /> PROJECT WORKSPACE</span><h1>Visualize &amp; Learn</h1><p>Turn your project blueprint into an explorable map and a practical learning plan.</p></div>
        <label className="workspace-project"><span>PROJECT</span><select value={project.id} onChange={event => setProjectId(event.target.value)}>{projects.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      </header>
      <div className="workspace-tabs" role="tablist" aria-label="Project workspace">
        <button type="button" role="tab" aria-selected={tab === 'visualize'} className={tab === 'visualize' ? 'active' : ''} onClick={() => changeTab('visualize')}><Network size={16} /> Visualize &amp; Explore</button>
        <button type="button" role="tab" aria-selected={tab === 'learn'} className={tab === 'learn' ? 'active' : ''} onClick={() => changeTab('learn')}><Layers3 size={16} /> Learn &amp; Explore</button>
      </div>
      {error && <p className="form-error" role="alert"><CircleAlert size={15} /> {error}</p>}
      {detailLoading ? <p className="page-loading"><LoaderCircle className="spin" size={18} /> Loading project analysis…</p>
        : run?.results ? tab === 'visualize' ? <VisualizationStudio project={project} run={run} workspace={workspace} /> : <LearningStudio project={project} run={run} workspace={workspace} />
          : <section className="workspace-empty panel"><Sparkles size={22} /><h2>Project analysis is not ready</h2><p>Submit this idea for analysis to generate project-specific diagrams and resources.</p></section>}
    </section>
  )
}

function VisualizationStudio({ project, run, workspace }: { project: ProjectIdea; run: PipelineRun; workspace: WorkspaceResult | null }) {
  const [view, setView] = useState<'mindmap' | 'architecture' | 'gallery'>('mindmap')
  return (
    <div className="studio-layout">
      <nav className="studio-subnav" aria-label="Visualization tools">
        <button type="button" className={view === 'mindmap' ? 'active' : ''} onClick={() => setView('mindmap')}><Network size={16} /> Mind map</button>
        <button type="button" className={view === 'architecture' ? 'active' : ''} onClick={() => setView('architecture')}><Layers3 size={16} /> Architecture</button>
        <button type="button" className={view === 'gallery' ? 'active' : ''} onClick={() => setView('gallery')}><Search size={16} /> Visual references</button>
      </nav>
      {view === 'mindmap' && <MindMap project={project} run={run} workspace={workspace} />}
      {view === 'architecture' && <Architecture project={project} run={run} workspace={workspace} />}
      {view === 'gallery' && <VisualGallery project={project} run={run} />}
      <div className="studio-data-note"><CircleAlert size={14} /> {workspace?.generationMode === 'live' ? 'AI-generated workspace' : workspace?.generationMode === 'demo' ? 'Built-in blueprint-based workspace (OpenAI key not configured)' : 'Workspace generated from your saved blueprint'} for <strong>{project.title}</strong>. Refresh the project analysis after changing the idea or technology stack.</div>
    </div>
  )
}

function MindMap({ project, run, workspace }: { project: ProjectIdea; run: PipelineRun; workspace: WorkspaceResult | null }) {
  const [zoom, setZoom] = useState(1)
  const [selected, setSelected] = useState('Concept')
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({})
  const svgRef = useRef<SVGSVGElement>(null)
  const scope = run.results!.scopeAndStack
  const nodes = useMemo(() => {
    if (workspace) {
      const aiNodes = [
        { id: 'Concept', label: workspace.mindMap.centralTopic, detail: scope.proposedSolution, x: 400, y: 220 },
        ...workspace.mindMap.branches.flatMap((branch, branchIndex) => [
          { id: `Branch ${branchIndex + 1}`, label: branch.label, detail: branch.detail, x: 180 + (branchIndex % 3) * 220, y: 70 + Math.floor(branchIndex / 3) * 300 },
          ...branch.children.map((child, childIndex) => ({ id: `Child ${branchIndex}-${childIndex}`, label: child.label, detail: child.detail, x: 180 + (branchIndex % 3) * 220 + (childIndex - 1) * 90, y: 150 + Math.floor(branchIndex / 3) * 300 })),
        ]),
      ]
      return aiNodes
    }
    const modules = scope.projectModules.slice(0, 5)
    const stack = scope.techStack.slice(0, 5)
    return [
      { id: 'Concept', label: project.title, detail: scope.proposedSolution, x: 400, y: 220 },
      ...modules.map((label, i) => ({ id: `Module ${i + 1}`, label, detail: `Core module for ${project.title}.`, x: 180 + (i % 3) * 220, y: 70 + Math.floor(i / 3) * 300 })),
      ...stack.map((item, i) => ({ id: `Tech ${i + 1}`, label: item.choice, detail: `${item.layer}: ${item.reason}`, x: 600 + (i % 2) * 210, y: 60 + i * 82 })),
    ]
  }, [project.title, scope, workspace])
  const pos = (id: string, fallback: { x: number; y: number }) => positions[id] ?? fallback
  const exportSvg = () => {
    if (!svgRef.current) return
    const source = new XMLSerializer().serializeToString(svgRef.current)
    const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }))
    const a = document.createElement('a'); a.href = url; a.download = `${project.title}-mind-map.svg`; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const exportPdf = () => {
    if (!svgRef.current) return
    const printWindow = window.open('', '_blank', 'width=900,height=700')
    if (!printWindow) return
    printWindow.document.write(`<html><head><title>${project.title} mind map</title><style>@page{size:landscape;margin:12mm}body{margin:0;display:grid;place-items:center;font-family:Arial}svg{width:100%;height:auto}</style></head><body>${new XMLSerializer().serializeToString(svgRef.current)}</body></html>`)
    printWindow.document.close()
    printWindow.onload = () => printWindow.print()
  }
  const toggleBranch = (id: string) => setCollapsed(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])
  const drag = (event: React.PointerEvent, id: string) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    const startX = event.clientX, startY = event.clientY
    const before = pos(id, nodes.find(node => node.id === id)!)
    const move = (moveEvent: PointerEvent) => setPositions(current => ({ ...current, [id]: { x: before.x + (moveEvent.clientX - startX) / zoom, y: before.y + (moveEvent.clientY - startY) / zoom } }))
    const end = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', end)
  }
  const selectedNode = nodes.find(node => node.id === selected)
  return (
    <div className="mindmap-layout">
      <div className="canvas-toolbar"><div><button type="button" className="icon-button" aria-label="Zoom out" onClick={() => setZoom(value => Math.max(.7, value - .1))}><ZoomOut size={16} /></button><span>{Math.round(zoom * 100)}%</span><button type="button" className="icon-button" aria-label="Zoom in" onClick={() => setZoom(value => Math.min(1.5, value + .1))}><ZoomIn size={16} /></button></div><div><button type="button" className="button button-ghost button-small" onClick={exportPdf}>Export PDF</button><button type="button" className="button button-ghost button-small" onClick={exportSvg}><ArrowDownToLine size={15} /> SVG</button></div></div>
      <div className="mindmap-canvas">
        <svg ref={svgRef} viewBox="0 0 900 460" role="img" aria-label={`Mind map for ${project.title}`} style={{ transform: `scale(${zoom})` }}>
          {nodes.filter(node => node.id !== 'Concept').map(node => {
            const start = pos('Concept', nodes[0]); const end = pos(node.id, node)
            if (collapsed.includes('Concept')) return null
            return <line key={`link-${node.id}`} x1={start.x} y1={start.y} x2={end.x} y2={end.y} className="mindmap-link" />
          })}
          {nodes.map(node => {
            const location = pos(node.id, node)
            if (collapsed.includes('Concept') && node.id !== 'Concept') return null
            return <g key={node.id} transform={`translate(${location.x} ${location.y})`} onPointerDown={event => drag(event, node.id)} onClick={() => setSelected(node.id)} className={`mindmap-node${selected === node.id ? ' selected' : ''}`} role="button" tabIndex={0}>
              <rect x="-78" y="-28" rx="12" width="156" height="56" />
              <text textAnchor="middle" y="5">{node.label.length > 21 ? `${node.label.slice(0, 20)}…` : node.label}</text>
              {node.id === 'Concept' && <circle cx="67" cy="-20" r="10" className="mindmap-expand" onClick={event => { event.stopPropagation(); toggleBranch(node.id) }} />}
            </g>
          })}
        </svg>
      </div>
      <aside className="node-details"><span className="muted-label">SELECTED NODE</span><h3>{selectedNode?.label}</h3><p>{selectedNode?.detail}</p><button type="button" className="button button-ghost button-small" onClick={() => toggleBranch(selected)}>Collapse / expand branch</button></aside>
    </div>
  )
}

function Architecture({ project, run, workspace }: { project: ProjectIdea; run: PipelineRun; workspace: WorkspaceResult | null }) {
  const [selected, setSelected] = useState('Frontend')
  const [zoom, setZoom] = useState(1)
  const svgRef = useRef<SVGSVGElement>(null)
  const stack = run.results!.scopeAndStack.techStack
  const hasAI = /machine|ai|ml|python|tensorflow|pytorch/i.test(`${project.description} ${stack.map(item => item.choice).join(' ')}`)
  const nodes = workspace ? workspace.architecture.layers.map((layer, index) => ({
    id: layer.name,
    x: workspace.architecture.layers.length === 1 ? 410 : 110 + index * (600 / (workspace.architecture.layers.length - 1)),
    y: 80,
    detail: layer.description,
    tech: layer.technology,
  })) : [
    { id: 'Frontend', x: 110, y: 80, detail: `User interface for ${project.title}.`, tech: stack.find(item => /front|web|react|ui/i.test(item.layer))?.choice ?? 'Web interface' },
    { id: 'API', x: 310, y: 80, detail: 'Handles authentication, validation and communication between the interface and services.', tech: stack.find(item => /api|server|backend/i.test(item.layer))?.choice ?? 'Application API' },
    { id: 'Database', x: 510, y: 80, detail: 'Stores project users, records and application state.', tech: stack.find(item => /database|data|mongo|sql/i.test(item.layer))?.choice ?? 'Application database' },
    ...(hasAI ? [{ id: 'AI / ML', x: 710, y: 80, detail: 'Processes project-specific inputs and produces model predictions or recommendations.', tech: stack.find(item => /ai|ml|python/i.test(item.choice))?.choice ?? 'AI/ML pipeline' }] : [{ id: 'Services', x: 710, y: 80, detail: 'External integrations and supporting project services.', tech: 'External services' }]),
  ]
  const selectedNode = nodes.find(node => node.id === selected) ?? nodes[0]
  const exportSvg = () => {
    if (!svgRef.current) return
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svgRef.current)], { type: 'image/svg+xml' }))
    const a = document.createElement('a'); a.href = url; a.download = `${project.title}-architecture.svg`; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const exportPdf = () => {
    if (!svgRef.current) return
    const printWindow = window.open('', '_blank', 'width=900,height=700')
    if (!printWindow) return
    printWindow.document.write(`<html><head><title>${project.title} architecture</title><style>@page{size:landscape;margin:12mm}body{margin:0;display:grid;place-items:center;font-family:Arial}svg{width:100%;height:auto}</style></head><body>${new XMLSerializer().serializeToString(svgRef.current)}</body></html>`)
    printWindow.document.close()
    printWindow.onload = () => printWindow.print()
  }
  return (
    <div className="architecture-layout">
      <div className="canvas-toolbar"><div><button type="button" className="icon-button" aria-label="Zoom out" onClick={() => setZoom(value => Math.max(.7, value - .1))}><ZoomOut size={16} /></button><span>{Math.round(zoom * 100)}%</span><button type="button" className="icon-button" aria-label="Zoom in" onClick={() => setZoom(value => Math.min(1.5, value + .1))}><ZoomIn size={16} /></button></div><div><button type="button" className="button button-ghost button-small" onClick={exportPdf}>Export PDF</button><button type="button" className="button button-ghost button-small" onClick={exportSvg}><ArrowDownToLine size={15} /> SVG</button></div></div>
      <div className="architecture-canvas">
        <svg ref={svgRef} viewBox="0 0 820 210" role="img" aria-label={`Architecture for ${project.title}`} style={{ transform: `scale(${zoom})` }}>
          {nodes.slice(0, -1).map((node, i) => <line key={node.id} x1={node.x + 70} y1={node.y} x2={nodes[i + 1].x - 70} y2={nodes[i + 1].y} className="architecture-flow" />)}
          {nodes.map(node => (
            <g key={node.id} transform={`translate(${node.x} ${node.y})`} className={`architecture-node${selected === node.id ? ' selected' : ''}`} onClick={() => setSelected(node.id)} role="button" tabIndex={0}>
              <rect x="-72" y="-42" width="144" height="84" rx="12" />
              <text textAnchor="middle" y="-8" className="architecture-title">{node.id}</text>
              <text textAnchor="middle" y="16" className="architecture-tech">{node.tech.length > 18 ? `${node.tech.slice(0, 17)}…` : node.tech}</text>
            </g>
          ))}
        </svg>
      </div>
      <aside className="node-details"><span className="muted-label">COMPONENT DETAILS</span><h3>{selectedNode.id}</h3><p>{selectedNode.detail}</p><strong>{selectedNode.tech}</strong></aside>
    </div>
  )
}

function VisualGallery({ project, run }: { project: ProjectIdea; run: PipelineRun }) {
  const [images, setImages] = useState<GalleryImage[]>([])
  const [galleryLoading, setGalleryLoading] = useState(false)
  const [galleryError, setGalleryError] = useState('')
  const scope = run.results!.scopeAndStack
  useEffect(() => {
    let cancelled = false
    setGalleryLoading(true)
    setGalleryError('')
    api.searchProjectGallery(project.id, `${project.title} ${scope.targetUsers}`).then(value => { if (!cancelled) setImages(value) }).catch(() => { if (!cancelled) setGalleryError('Live image search is unavailable. Showing the curated project references below.') }).finally(() => { if (!cancelled) setGalleryLoading(false) })
    return () => { cancelled = true }
  }, [project.id, project.title, scope.targetUsers])
  const references = [
    { title: 'User interface patterns', source: 'Mobbin', url: 'https://mobbin.com/', description: 'Browse real product UI patterns and adapt the interaction style to the project.' },
    { title: 'Architecture diagram guide', source: 'Mermaid documentation', url: 'https://mermaid.js.org/intro/', description: 'A diagram notation guide for system flows, sequences and component relationships.' },
    { title: 'Accessible web dashboard examples', source: 'WAI-ARIA Authoring Practices', url: 'https://www.w3.org/WAI/ARIA/apg/patterns/', description: 'Accessible interaction patterns for tabs, menus, tables and dialogs.' },
  ]
  return (
    <div className="visual-gallery">
      {galleryLoading && <article className="visual-reference"><div className="visual-reference-preview"><LoaderCircle className="spin" size={24} /><span>Loading project images…</span></div></article>}
      {galleryError && <p className="studio-data-note"><CircleAlert size={14} /> {galleryError}</p>}
      {images.map(image => <article className="visual-reference" key={image.id}>
        <img className="visual-image" src={image.thumb ?? image.url} alt={image.alt} loading="lazy" />
        <div><span className="muted-label">{image.source}</span><h3>{image.photographer ? `Photo by ${image.photographer}` : 'Project visual reference'}</h3><p>{image.alt}</p>{image.photographerUrl && <a className="button button-ghost button-small" href={image.photographerUrl} target="_blank" rel="noreferrer">View photographer <ExternalLink size={14} /></a>}</div>
      </article>)}
      {references.map(reference => <article className="visual-reference" key={reference.title}>
        <div className="visual-reference-preview"><Network size={28} /><span>{project.title}</span></div>
        <div><span className="muted-label">{reference.source}</span><h3>{reference.title}</h3><p>{reference.description}</p><small>Project context: {scope.targetUsers}</small><a className="button button-ghost button-small" href={reference.url} target="_blank" rel="noreferrer">Open source <ExternalLink size={14} /></a></div>
      </article>)}
    </div>
  )
}

function LearningStudio({ project, run, workspace }: { project: ProjectIdea; run: PipelineRun; workspace: WorkspaceResult | null }) {
  const [completed, setCompleted] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`stratum-roadmap:${project.id}`) ?? '[]') } catch { return [] }
  })
  const [saved, setSaved] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(`stratum-resources:${project.id}`) ?? '[]') } catch { return [] }
  })
  const [filter, setFilter] = useState('')
  const [youtubeVideos, setYoutubeVideos] = useState<Record<string, YouTubeVideo[]>>({})
  const scope = run.results!.scopeAndStack
  const stack = scope.techStack.map(item => item.choice)
  const resources = useMemo(() => {
    const base = [
      { id: 'mdn', title: 'MDN Web Docs', group: 'Web', url: 'https://developer.mozilla.org/', description: 'Official standards and guides for HTML, CSS and JavaScript.' },
      { id: 'react', title: 'React Documentation', group: 'Frontend', url: 'https://react.dev/', description: 'Official React concepts, examples and API reference.' },
      { id: 'python', title: 'Python Documentation', group: 'Backend / AI', url: 'https://docs.python.org/', description: 'Official language reference and tutorials.' },
      { id: 'mongodb', title: 'MongoDB Documentation', group: 'Database', url: 'https://www.mongodb.com/docs/', description: 'Official database, schema and application guidance.' },
      { id: 'github', title: 'GitHub Skills', group: 'Tools', url: 'https://skills.github.com/', description: 'Practical, guided learning for Git and GitHub workflows.' },
      { id: 'node', title: 'Node.js Documentation', group: 'Backend', url: 'https://nodejs.org/docs/latest/api/', description: 'Official Node.js runtime API and module reference.' },
    ]
    const text = `${project.description} ${stack.join(' ')}`.toLowerCase()
    const relevant = base.filter(item => text.includes(item.id) || (item.id === 'react' && /react|javascript|typescript|frontend|web/.test(text)) || (item.id === 'python' && /python|machine|ai|ml|data/.test(text)) || (item.id === 'mongodb' && /mongo|database/.test(text)) || (item.id === 'node' && /node|api|backend/.test(text)) || item.id === 'github')
    const aiResources = workspace?.learning.resources.map((resource, index) => ({
      id: `ai-${index}`,
      title: resource.title,
      group: `${resource.provider} · ${resource.skillLevel}`,
      url: resource.url,
      description: resource.description,
    })) ?? []
    return aiResources.length ? aiResources : (relevant.length ? relevant : base)
  }, [project.description, stack.join('|'), workspace])
  const toggleSaved = (id: string) => setSaved(current => {
    const next = current.includes(id) ? current.filter(item => item !== id) : [...current, id]
    localStorage.setItem(`stratum-resources:${project.id}`, JSON.stringify(next))
    return next
  })
  const toggleCompleted = (id: string) => setCompleted(current => {
    const next = current.includes(id) ? current.filter(item => item !== id) : [...current, id]
    localStorage.setItem(`stratum-roadmap:${project.id}`, JSON.stringify(next))
    return next
  })
  const weeks = Math.max(4, Math.min(project.durationWeeks, 8))
  const roadmap = workspace?.learning.roadmap.map(item => ({
    id: `ai-week-${item.week}`,
    title: item.title,
    text: `${item.description}${item.resources.length ? ` Resources: ${item.resources.join(', ')}` : ''}`,
  })) ?? [
    { id: 'fundamentals', title: 'Programming fundamentals', text: 'Review data structures, control flow and debugging for the selected stack.' },
    { id: 'frontend', title: 'Frontend implementation', text: 'Learn the UI framework and build the first usable project screen.' },
    { id: 'backend', title: 'Backend and APIs', text: 'Understand routes, validation, error handling and service communication.' },
    { id: 'database', title: 'Database and data flow', text: 'Model the project data and implement create/read/update operations.' },
    { id: 'core', title: 'Core project modules', text: scope.projectModules.slice(0, 2).join(' · ') || 'Implement the highest-priority project features.' },
    { id: 'testing', title: 'Testing and integration', text: 'Test critical flows, fix defects and document setup instructions.' },
  ].slice(0, weeks)
  const progress = roadmap.length ? Math.round(completed.filter(id => roadmap.some(item => item.id === id)).length / roadmap.length * 100) : 0
  useEffect(() => {
    let cancelled = false
    stack.slice(0, 4).forEach((technology, index) => {
      api.searchProjectVideos(project.id, `${technology} ${index === 0 ? 'beginner tutorial' : 'project tutorial'} programming`).then(videos => {
        if (!cancelled) setYoutubeVideos(current => ({ ...current, [technology]: videos }))
      }).catch(() => undefined)
    })
    return () => { cancelled = true }
  }, [project.id, stack.join('|')])
  const visibleResources = resources.filter(item => `${item.title} ${item.description}`.toLowerCase().includes(filter.toLowerCase()))
  return (
    <div className="learning-layout">
      <section className="learning-main panel">
        <div className="panel-head"><div><h2>Personalized learning roadmap</h2><p>Adapted to {project.durationWeeks} available project weeks.</p></div><strong>{progress}%</strong></div>
        <div className="learning-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>
        <ol className="learning-roadmap">{roadmap.map((item, index) => <li key={item.id} className={completed.includes(item.id) ? 'done' : ''}><button type="button" onClick={() => toggleCompleted(item.id)} aria-label={`${completed.includes(item.id) ? 'Mark incomplete' : 'Mark complete'}: ${item.title}`}><span>{completed.includes(item.id) ? '✓' : index + 1}</span><div><small>Week {index + 1}</small><strong>{item.title}</strong><p>{item.text}</p></div></button></li>)}</ol>
      </section>
      <aside className="learning-resources panel">
        <div className="panel-head"><h2>Official resources</h2></div>
        <label className="resource-search"><Search size={15} /><input value={filter} onChange={event => setFilter(event.target.value)} placeholder="Filter resources" /></label>
        <div className="resource-list">{visibleResources.map(resource => <article key={resource.id}><div><span className="muted-label">{resource.group}</span><h3>{resource.title}</h3><p>{resource.description}</p></div><div className="resource-actions"><a className="button button-ghost button-small" href={resource.url} target="_blank" rel="noreferrer">Open <ExternalLink size={14} /></a><button type="button" className="icon-button" aria-label={saved.includes(resource.id) ? 'Remove saved resource' : 'Save resource'} onClick={() => toggleSaved(resource.id)}>{saved.includes(resource.id) ? <BookmarkCheck size={17} /> : <Bookmark size={17} />}</button></div></article>)}</div>
        <h3 className="youtube-heading">YouTube tutorials</h3>
        {stack.slice(0, 4).flatMap((technology, index) => {
          const videos = youtubeVideos[technology] ?? []
          return videos.length ? videos.slice(0, 2).map(video => <a className="youtube-resource youtube-video" key={`${technology}-${video.id}`} href={video.url} target="_blank" rel="noreferrer">{video.thumbnail ? <img src={video.thumbnail} alt="" /> : <span><Plus size={14} /></span>}<div><strong>{video.title}</strong><p>{video.channelTitle} · {technology}</p></div><ExternalLink size={14} /></a>) :
            [<a className="youtube-resource" key={technology} href={`https://www.youtube.com/results?search_query=${encodeURIComponent(`${technology} tutorial ${index === 0 ? 'beginner' : 'project'} programming`)}`} target="_blank" rel="noreferrer"><span><Plus size={14} /></span><div><strong>Search verified YouTube tutorials</strong><p>{technology} · opens YouTube search</p></div><ExternalLink size={14} /></a>]
        })}
      </aside>
    </div>
  )
}
