import { createPortal } from 'preact/compat';
import { useEffect, useRef } from 'preact/hooks';
import type { AdminDayRoster } from './types';
import './class-roster-print.css';

export function ClassRosterPrint({ name, day, students, onClose }: {
  name: string;
  day: string;
  students: AdminDayRoster['enrollments'];
  onClose: () => void;
}) {
  const print = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const trigger = document.activeElement;
    print.current?.focus();
    document.documentElement.classList.add('mima-admin-printing-roster');
    return () => {
      document.documentElement.classList.remove('mima-admin-printing-roster');
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return createPortal(
    <div class="mima-admin-roster-print-overlay" role="dialog" aria-modal="true" aria-labelledby="admin-roster-print-title"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
        if (event.key === 'Tab') {
          event.preventDefault();
          (document.activeElement === print.current ? close.current : print.current)?.focus();
        }
      }}>
      <article class="mima-admin-roster-print">
        <div class="mima-admin-roster-print-actions">
          <button ref={print} type="button" onClick={() => window.print()}>Print sign-in sheet</button>
          <button ref={close} type="button" onClick={onClose}>Close preview</button>
        </div>
        <h2 id="admin-roster-print-title">Class sign-in sheet</h2>
        <p>{name} · {day}</p>
        <p class="mima-admin-roster-print-date">Date <span /></p>
        <table>
          <thead><tr>
            <th scope="col">Student</th><th scope="col">Here</th><th scope="col">Away</th><th scope="col">Notes</th>
          </tr></thead>
          <tbody>
            {students.map((student) => (
              <tr key={`${student.id}:${student.studentId}`}>
                <th scope="row">{student.studentName}</th>
                <td aria-label="Blank Here box"><span class="mima-admin-roster-print-box" /></td>
                <td aria-label="Blank Away box"><span class="mima-admin-roster-print-box" /></td>
                <td />
              </tr>
            ))}
            {[1, 2, 3].map((line) => <tr key={line}>
              <th scope="row">Added at the door</th><td /><td /><td />
            </tr>)}
          </tbody>
        </table>
      </article>
    </div>,
    document.body,
  );
}
