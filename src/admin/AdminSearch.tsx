import { useEffect, useRef, useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { AdminLoading, AdminReadError } from './AdminReadState';
import type { AdminClass, AdminStudentName } from './types';
import { useAdminResource } from './useAdminResource';
import './admin-search.css';

type SearchClass = Pick<AdminClass, 'id' | 'name' | 'code'>;
const searchText = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function AdminSearch({ classes, session, onUnauthorized, onStudent, onClass }: {
  classes?: SearchClass[];
  session: AdminSession;
  onUnauthorized: () => void;
  onStudent: (student: AdminStudentName) => void;
  onClass: (id: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [started, setStarted] = useState(false);
  const [open, setOpen] = useState(false);
  const [studentsOnly, setStudentsOnly] = useState(false);
  const [revision, setRevision] = useState(0);
  const { data, failed, errorStatus } = useAdminResource<AdminStudentName[]>(started ? 'student-names' : null, session, revision, onUnauthorized, true);
  const terms = searchText(query.trim()).split(/\s+/);
  const matches = (value: string) => {
    const text = searchText(value);
    return terms.every((term) => text.includes(term));
  };
  const canSearch = query.trim().length >= 2;
  const studentMatches = canSearch ? data?.filter(({ name }) => matches(name)) ?? [] : [];
  const students = studentMatches.slice(0, 6);
  const classMatches = canSearch && !studentsOnly
    ? classes?.filter(({ name, code }) => matches(`${name} ${code ?? ''}`)).slice(0, 6) ?? [] : [];
  const show = open && (studentsOnly || canSearch);

  function focusStudentSearch() {
    setStudentsOnly(true);
    setOpen(true);
    input.current?.focus();
    input.current?.select();
  }

  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        focusStudentSearch();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  useEffect(() => {
    if (!show) return;
    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [show]);

  function select(action: () => void) {
    setQuery('');
    setOpen(false);
    setStudentsOnly(false);
    action();
  }

  return (
    <div class="mima-admin-search" ref={container} role="search" aria-label="Admin search"
      onFocusOut={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (!show) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (event.target !== input.current) input.current?.focus();
          setOpen(false);
          setStudentsOnly(false);
          return;
        }
        const keys = ['ArrowDown', 'ArrowUp', 'Enter'];
        if (!keys.includes(event.key)) return;
        const results = Array.from(container.current?.querySelectorAll<HTMLButtonElement>('[data-search-result]') ?? []);
        if (!results.length) return;
        if (event.key === 'Enter') {
          if (event.target === input.current && results.length === 1) {
            event.preventDefault();
            results[0].click();
          }
          return;
        }
        const index = results.findIndex((button) => button === event.target);
        if (index === -1 && event.target !== input.current) return;
        event.preventDefault();
        if (event.key === 'ArrowDown') results[(index + 1) % results.length].focus();
        else if (index === 0) input.current?.focus();
        else results[index === -1 ? results.length - 1 : index - 1].focus();
      }}>
      <div class="mima-admin-search-controls">
        <input ref={input} type="search" aria-label={studentsOnly ? "Search student names" : "Search students or classes"}
          placeholder={studentsOnly ? 'Student name' : 'Search students or classes'} value={query}
          aria-controls={show ? 'mima-admin-search-results' : undefined}
          onFocus={() => setOpen(true)} onInput={(event) => {
            const value = event.currentTarget.value;
            setQuery(value);
            setOpen(true);
            if (value.trim().length >= 2) setStarted(true);
          }} />
        <button type="button" class="mima-admin-search-jump" aria-keyshortcuts="Control+K Meta+K"
          aria-pressed={studentsOnly && open} onClick={() => {
            if (studentsOnly && open) {
              setStudentsOnly(false);
              setOpen(canSearch);
            } else focusStudentSearch();
          }}>Student search</button>
      </div>
      {show && <div id="mima-admin-search-results" class="mima-admin-panel mima-admin-search-results" aria-label="Search results">
        {!canSearch && <p role="status">Enter at least two characters of the student's name.</p>}
        {!!students.length && <ul aria-label="Students">{students.map((student) => (
          <li key={student.id}><button type="button" data-search-result onClick={() => select(() => onStudent(student))}>
            <strong>{student.name}</strong><small>Student</small>
          </button></li>
        ))}</ul>}
        {!!classMatches.length && <ul aria-label="Classes">{classMatches.map((entry) => (
          <li key={entry.id}><button type="button" data-search-result onClick={() => select(() => onClass(entry.id))}>
            <strong>{entry.name}</strong><small>Class</small>
          </button></li>
        ))}</ul>}
        {studentMatches.length > students.length && <p role="status">Showing {students.length} of {studentMatches.length} students. Enter more of the name to narrow the results.</p>}
        {canSearch && (failed ? <AdminReadError label="student search" status={errorStatus} onRetry={() => setRevision((value) => value + 1)} />
          : !data ? <AdminLoading label="student search" />
            : !students.length && !classMatches.length && <p class="mima-admin-empty" role="status">{studentsOnly ? 'No students found.' : 'No students or classes found.'}</p>)}
      </div>}
    </div>
  );
}
