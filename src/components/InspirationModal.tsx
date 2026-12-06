import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Sparkles, X } from 'lucide-react'

const MESSAGES = [
  'Every great innovation begins with someone who refuses to give up. Keep building.',
  'Your first version does not have to be perfect. It just has to exist.',
  'Do not compare your beginning with someone else’s finished product.',
  'Every bug you fix brings you one step closer to becoming a better developer.',
  'Small progress every day leads to extraordinary results.',
  'You do not need to know everything before you begin. Learn while you build.',
  'Your ideas deserve to become reality. Give them a chance.',
  'The best way to become a developer is to keep developing.',
  'Mistakes are not failures. They are part of the engineering process.',
  'One day, the project you are building today could become someone’s inspiration.',
  'A working prototype is built from one thoughtful step at a time.',
  'Curiosity is your best tool; consistency is your strongest skill.',
  'Ask better questions, test your assumptions, and keep moving.',
  'Progress is visible only when you give yourself a chance to begin.',
  'Good software is shaped by feedback, patience and repeated learning.',
  'Today is a good day to finish the smallest useful thing.',
  'Build for real users, even if the first user is a classmate.',
  'Your effort today becomes the confidence you feel tomorrow.',
  'Complex problems become manageable when divided into clear modules.',
  'Debugging is learning with a faster feedback loop.',
  'The courage to share an unfinished idea is an engineering skill too.',
  'Keep a record of what you learn; it is the foundation of your next project.',
  'A strong project is not about using every technology. It is about solving the right problem.',
  'You already know more than you did before the last version.',
  'Let your milestones measure progress, not perfection.',
  'Every test you write protects the work that comes after it.',
  'Turn uncertainty into an experiment and turn feedback into improvement.',
  'Great teams listen carefully before they start building.',
  'Your project is a journey of decisions. Make the next decision clear.',
  'Show up, learn something, build something, and leave a useful record.',
]

export function InspirationModal({ studentName }: { studentName: string }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (sessionStorage.getItem('stratum-inspiration-dismissed') === '1') return
    const day = new Date().toISOString().slice(0, 10)
    const seed = [...`${day}-${studentName}`].reduce((sum, char) => sum + char.charCodeAt(0), 0)
    setOpen(true)
    sessionStorage.setItem('stratum-inspiration-seed', String(seed))
  }, [studentName])
  const seed = Number(sessionStorage.getItem('stratum-inspiration-seed') ?? '0')
  const message = MESSAGES[seed % MESSAGES.length]
  const dismiss = () => {
    sessionStorage.setItem('stratum-inspiration-dismissed', '1')
    setOpen(false)
  }
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="inspiration-backdrop" role="presentation" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.section className="inspiration-modal" role="dialog" aria-modal="true" aria-labelledby="inspiration-title" initial={{ opacity: 0, y: 18, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: .98 }} transition={{ duration: .24 }}>
            <button className="inspiration-close" type="button" aria-label="Dismiss inspiration" onClick={dismiss}><X size={18} /></button>
            <div className="inspiration-art" aria-hidden="true"><span /><Sparkles size={28} /><i /></div>
            <span className="muted-label">DAILY INSPIRATION</span>
            <h2 id="inspiration-title">Keep moving, {studentName.split(' ')[0]}.</h2>
            <p>{message}</p>
            <button className="button button-primary" type="button" onClick={dismiss}>Let&apos;s Build</button>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
