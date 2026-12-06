import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { EnrollmentFullness } from '../api/enrollmentWrites';
import { todayInStudioTz } from '../domain/dates';
import type { AdminSession } from './api';
import { classWeekday } from './adminClassSchedule';
import {
  createActionRequestId,
  postAdminEnrollmentAction,
  type AdminEnrollmentActionCommand,
} from './enrollmentActionsApi';
import {
  ACTION_LABELS,
  REMOVE_REASONS,
  addWeeksIso,
  availableRowActions,
  buildFieldDiffs,
  classFullnessFor,
  enrollmentErrorMessage,
  futureRemoveStatus,
  groupClassesByDay,
  matchesClassWeekday,
  nextWeekdayDate,
  previousWeekdayDate,
  type ActionClassOption,
  type ActionEnrollmentTarget,
  type FieldChange,
  type RemoveReason,
  type RowActionKind,
} from './enrollmentActionsHelpers';
import type { AdminStudentName } from './types';
import './enrollment-actions.css';

export type EnrollmentActionIntent =
  | { kind: RowActionKind; target: ActionEnrollmentTarget }
  | { kind: 'add-enrolled' | 'add-waitlist'; targetClass: ActionClassOption };

export interface EnrollmentActionsContext {
  enabled: boolean;
  onOpen: (intent: EnrollmentActionIntent) => void;
}

export interface EnrollmentActionOutcome {
  message: string;
  fullness?: EnrollmentFullness | null;
  undoLogId?: string;
}

export function EnrollmentActionBar({
  target,
  actions,
}: {
  target: ActionEnrollmentTarget;
  actions?: EnrollmentActionsContext;
}) {
  if (!actions?.enabled) return null;
  const allowed = availableRowActions(target);
  if (!allowed.length) return null;
  return (
    <div
      class="mima-enroll-action-bar"
      role="group"
      aria-label={`Enrollment actions for ${target.studentName}`}
      data-testid="enrollment-action-bar"
      onClick={(event) => event.stopPropagation()}
    >
      {allowed.map((kind) => (
        <button
          key={kind}
          type="button"
          class={kind === 'remove' || kind === 'trial-outcome' ? 'mima-enroll-btn mima-enroll-btn--quiet' : 'mima-enroll-btn'}
          data-enroll-action={kind}
          onClick={(event) => {
            event.stopPropagation();
            actions.onOpen({ kind, target });
          }}
        >
          {ACTION_LABELS[kind]}
        </button>
      ))}
    </div>
  );
}

export function ClassEnrollmentActionButtons({
  targetClass,
  actions,
}: {
  targetClass: ActionClassOption;
  actions?: EnrollmentActionsContext;
}) {
  if (!actions?.enabled) return null;
  return (
    <div class="mima-enroll-class-actions" role="group" aria-label={`Add student to ${targetClass.name}`} data-testid="class-enrollment-actions">
      <button
        type="button"
        class="mima-enroll-btn mima-enroll-btn--primary"
        data-enroll-action="add-enrolled"
        onClick={() => actions.onOpen({ kind: 'add-enrolled', targetClass })}
      >
        Enroll student
      </button>
      <button
        type="button"
        class="mima-enroll-btn"
        data-enroll-action="add-waitlist"
        onClick={() => actions.onOpen({ kind: 'add-waitlist', targetClass })}
      >
        Waitlist student
      </button>
    </div>
  );
}

function FullnessPill({ fullness, prefix }: { fullness: EnrollmentFullness; prefix?: string }) {
  const overBy = fullness.available !== null && fullness.available < 0 ? Math.abs(fullness.available) : 0;
  return (
    <span
      class={fullness.overCapacity ? 'mima-enroll-fullness mima-enroll-fullness--amber' : 'mima-enroll-fullness'}
      data-testid={fullness.overCapacity ? 'enroll-overcap-badge' : 'enroll-fullness-badge'}
      data-over-capacity={fullness.overCapacity ? 'true' : 'false'}
    >
      {prefix ? `${prefix}: ` : ''}
      <strong>{fullness.label}</strong>
      {fullness.overCapacity && overBy > 0 ? ` · Over capacity by ${overBy} (allowed)` : ''}
    </span>
  );
}

function DiffPreview({ diffs }: { diffs: FieldChange[] }) {
  let lastSection: string | undefined;
  return (
    <section class="mima-enroll-diff" aria-label="What will change" data-testid="enrollment-diff-preview">
      <h4>What will change</h4>
      <table class="mima-enroll-diff-table">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Current</th>
            <th scope="col">New</th>
          </tr>
        </thead>
        <tbody>
          {diffs.map((item, idx) => {
            const showSection = item.section && item.section !== lastSection;
            lastSection = item.section;
            return (
              <>
                {showSection && (
                  <tr key={`sec-${idx}`} class="mima-enroll-diff-section">
                    <th scope="colgroup" colSpan={3}>{item.section}</th>
                  </tr>
                )}
                <tr key={`row-${idx}`} data-diff-field={item.field}>
                  <th scope="row">{item.field}</th>
                  <td class="mima-enroll-diff-old">{item.from}</td>
                  <td class="mima-enroll-diff-new">→ {item.to}</td>
                </tr>
              </>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function EnrollmentActionSheet({
  intent,
  classes,
  students = [],
  session,
  today = todayInStudioTz(),
  onClose,
  onSuccess,
  submitAction = postAdminEnrollmentAction,
}: {
  intent: EnrollmentActionIntent;
  classes: ActionClassOption[];
  students?: AdminStudentName[];
  session: AdminSession;
  today?: string;
  onClose: () => void;
  onSuccess: (outcome: EnrollmentActionOutcome) => void;
  submitAction?: typeof postAdminEnrollmentAction;
}) {
  const isAddMode = 'targetClass' in intent;
  const target = 'target' in intent ? intent.target : null;
  const currentClass = useMemo(
    () => ('targetClass' in intent
      ? intent.targetClass
      : classes.find((c) => c.id === intent.target.classId) ?? null),
    [classes, intent],
  );
  const currentDay = currentClass ? classWeekday(currentClass) : undefined;

  const dayGroups = useMemo(
    () => groupClassesByDay(classes, intent.kind === 'move' ? target?.classId : undefined),
    [classes, intent.kind, target?.classId],
  );

  // Move / Waitlist class picker state (day chips -> class)
  const [selectedDay, setSelectedDay] = useState<string>(() => dayGroups[0]?.day ?? '');
  const classesOnSelectedDay = useMemo(
    () => dayGroups.find((g) => g.day === selectedDay)?.classes ?? dayGroups[0]?.classes ?? [],
    [dayGroups, selectedDay],
  );
  const [targetClassId, setTargetClassId] = useState<string>(() => classesOnSelectedDay[0]?.id ?? '');
  const pickedTargetClass = useMemo(
    () => classes.find((c) => c.id === targetClassId) ?? classesOnSelectedDay[0] ?? null,
    [classes, classesOnSelectedDay, targetClassId],
  );
  const pickedTargetDay = pickedTargetClass ? classWeekday(pickedTargetClass) : undefined;

  // Student search/type-ahead for class-board add-enrolled / add-waitlist
  const [studentQuery, setStudentQuery] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<AdminStudentName | null>(null);
  const matchingStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    const list = q ? students.filter((s) => s.name.toLowerCase().includes(q)) : students;
    return list.slice(0, 7);
  }, [studentQuery, students]);

  // Dates & options
  const [firstDay, setFirstDay] = useState<string>(() => {
    if (intent.kind === 'move' || intent.kind === 'waitlist') {
      return nextWeekdayDate(today, pickedTargetDay);
    }
    return nextWeekdayDate(today, currentDay);
  });
  const [lastDay, setLastDay] = useState<string>(() =>
    intent.kind === 'remove' ? previousWeekdayDate(today, currentDay) : nextWeekdayDate(today, currentDay),
  );
  const [pauseStart, setPauseStart] = useState<string>(() => nextWeekdayDate(today, currentDay));
  const [pauseEnd, setPauseEnd] = useState<string>(() => addWeeksIso(nextWeekdayDate(today, currentDay), 2));
  const [holdSpot, setHoldSpot] = useState(true);
  const [reason, setReason] = useState<RemoveReason>('not-continuing');

  // Fresh personal PIN & submission state
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onClose]);

  const selectDay = (day: string) => {
    setSelectedDay(day);
    const firstClass = dayGroups.find((g) => g.day === day)?.classes[0];
    if (firstClass) {
      setTargetClassId(firstClass.id);
      const clsDay = classWeekday(firstClass);
      setFirstDay(nextWeekdayDate(intent.kind === 'move' ? lastDay : today, clsDay));
    }
    setError(null);
    requestIdRef.current = null;
  };

  const selectTargetClass = (cls: ActionClassOption) => {
    setTargetClassId(cls.id);
    const clsDay = classWeekday(cls);
    setFirstDay(nextWeekdayDate(intent.kind === 'move' ? lastDay : today, clsDay));
    setError(null);
    requestIdRef.current = null;
  };

  // Projected fullness when adding/enrolling/moving into a class
  const projectedClassFullness = useMemo<EnrollmentFullness | null>(() => {
    if (intent.kind === 'enroll' && currentClass) {
      return classFullnessFor(currentClass, today, 1);
    }
    if (intent.kind === 'add-enrolled' && currentClass) {
      return classFullnessFor(currentClass, today, 1);
    }
    if (intent.kind === 'move' && pickedTargetClass) {
      return classFullnessFor(pickedTargetClass, today, 1);
    }
    return null;
  }, [currentClass, intent.kind, pickedTargetClass, today]);

  const diffs = useMemo<FieldChange[]>(() => {
    if ('targetClass' in intent) {
      return buildFieldDiffs({
        kind: 'add',
        studentName: selectedStudent?.name ?? '(choose student)',
        className: intent.targetClass.name,
        mode: intent.kind === 'add-enrolled' ? 'enrolled' : 'waitlist',
        firstDay,
      });
    }
    if (intent.kind === 'enroll') return buildFieldDiffs({ kind: 'enroll', target: intent.target, firstDay });
    if (intent.kind === 'pause') {
      return buildFieldDiffs({ kind: 'pause', target: intent.target, pauseStart, pauseEnd, holdSpot });
    }
    if (intent.kind === 'move') {
      return buildFieldDiffs({
        kind: 'move',
        target: intent.target,
        targetClassName: pickedTargetClass?.name ?? '(choose class)',
        lastDay,
        firstDay,
      });
    }
    if (intent.kind === 'waitlist') {
      return buildFieldDiffs({
        kind: 'add',
        studentName: intent.target.studentName,
        className: pickedTargetClass?.name ?? '(choose class)',
        mode: 'waitlist',
        firstDay,
      });
    }
    if (intent.kind === 'remove') {
      return buildFieldDiffs({ kind: 'remove', target: intent.target, lastDay, reason, today });
    }
    return buildFieldDiffs({ kind: 'trial-outcome', target: intent.target });
  }, [firstDay, holdSpot, intent, lastDay, pauseEnd, pauseStart, pickedTargetClass?.name, reason, selectedStudent?.name, today]);

  const validationError = useMemo<string | null>(() => {
    if (intent.kind === 'add-enrolled' || intent.kind === 'add-waitlist') {
      if (!selectedStudent) return 'Choose a student first.';
      if (!matchesClassWeekday(firstDay, currentDay)) {
        return currentDay ? `First day must be a ${currentDay}.` : 'Pick a valid first day.';
      }
      return null;
    }
    if (intent.kind === 'enroll') {
      if (!matchesClassWeekday(firstDay, currentDay)) {
        return currentDay ? `First day must be a ${currentDay}.` : 'Pick a valid first day.';
      }
      return null;
    }
    if (intent.kind === 'waitlist') {
      if (!pickedTargetClass) return 'Choose a class first.';
      if (!matchesClassWeekday(firstDay, pickedTargetDay)) {
        return pickedTargetDay ? `Start date must be a ${pickedTargetDay}.` : 'Pick a valid start date.';
      }
      return null;
    }
    if (intent.kind === 'pause') {
      if (!matchesClassWeekday(pauseStart, currentDay) || !matchesClassWeekday(pauseEnd, currentDay)) {
        return currentDay ? `Both pause dates must be a ${currentDay}.` : 'Pick valid pause dates.';
      }
      if (pauseStart >= pauseEnd) return 'First class back must be after last class before pause.';
      if (target?.firstDay && pauseStart < target.firstDay) return `Pause start cannot be before first day (${target.firstDay}).`;
      return null;
    }
    if (intent.kind === 'move') {
      if (!pickedTargetClass) return 'Choose a destination class.';
      if (!matchesClassWeekday(lastDay, currentDay)) {
        return currentDay ? `Last day in current class must be a ${currentDay}.` : 'Pick a valid last day.';
      }
      if (target?.firstDay && lastDay < target.firstDay) return `Last day cannot be before first day (${target.firstDay}).`;
      if (!matchesClassWeekday(firstDay, pickedTargetDay)) {
        return pickedTargetDay ? `First day in new class must be a ${pickedTargetDay}.` : 'Pick a valid first day.';
      }
      return null;
    }
    if (intent.kind === 'remove') {
      if (!matchesClassWeekday(lastDay, currentDay)) {
        return currentDay ? `Last day must be a ${currentDay}.` : 'Pick a valid last day.';
      }
      if (target?.firstDay && lastDay < target.firstDay) return `Last day cannot be before first day (${target.firstDay}).`;
      return null;
    }
    return null;
  }, [currentDay, firstDay, intent.kind, lastDay, pauseEnd, pauseStart, pickedTargetClass, pickedTargetDay, selectedStudent, target?.firstDay]);

  const title = (() => {
    if ('targetClass' in intent) {
      return intent.kind === 'add-enrolled'
        ? `Enroll student in ${intent.targetClass.name}`
        : `Waitlist student for ${intent.targetClass.name}`;
    }
    if (intent.kind === 'enroll') return `Enroll ${intent.target.studentName}`;
    if (intent.kind === 'waitlist') return `Waitlist ${intent.target.studentName}`;
    if (intent.kind === 'pause') return `Pause ${intent.target.studentName}`;
    if (intent.kind === 'move') return `Move ${intent.target.studentName}`;
    if (intent.kind === 'remove') return `Remove ${intent.target.studentName}`;
    return `Clear trial: ${intent.target.studentName}`;
  })();

  const buildCommand = (): AdminEnrollmentActionCommand | null => {
    if ('targetClass' in intent) {
      if (!selectedStudent) return null;
      return {
        action: 'add',
        studentId: selectedStudent.id,
        classId: intent.targetClass.id,
        kind: intent.kind === 'add-enrolled' ? 'enrolled' : 'waitlist',
        firstDay,
      };
    }
    if (intent.kind === 'enroll') return { action: 'enroll', enrollmentId: intent.target.id, firstDay };
    if (intent.kind === 'waitlist') {
      if (!pickedTargetClass) return null;
      return {
        action: 'add',
        studentId: intent.target.studentId,
        classId: pickedTargetClass.id,
        kind: 'waitlist',
        firstDay,
      };
    }
    if (intent.kind === 'pause') {
      return { action: 'pause', enrollmentId: intent.target.id, pauseStart, pauseEnd, holdSpot };
    }
    if (intent.kind === 'move') {
      if (!pickedTargetClass) return null;
      return {
        action: 'move',
        enrollmentId: intent.target.id,
        targetClassId: pickedTargetClass.id,
        lastDay,
        firstDay,
      };
    }
    if (intent.kind === 'remove') {
      if (lastDay > today) {
        return { action: 'status', enrollmentId: intent.target.id, status: futureRemoveStatus(reason), lastDay };
      }
      return { action: 'remove', enrollmentId: intent.target.id, lastDay, reason };
    }
    return { action: 'trial-outcome', enrollmentId: intent.target.id, outcome: 'not-continuing' };
  };

  async function handleConfirm(event: Event) {
    event.preventDefault();
    if (busy || validationError) return;
    if (!/^\d{4}$/.test(pin)) {
      setError('Enter your 4-digit personal PIN to confirm.');
      return;
    }
    const command = buildCommand();
    if (!command) return;
    const reqId = requestIdRef.current ?? createActionRequestId('enr');
    requestIdRef.current = reqId;
    setBusy(true);
    setError(null);
    const submittedPin = pin;
    setPin('');
    try {
      const response = await submitAction(command, reqId, submittedPin, session);
      if (response.status === 200 && response.body.ok) {
        const fullness = response.body.fullness ?? null;
        const summaryLabel = 'targetClass' in intent
          ? `${selectedStudent?.name ?? 'Student'} ${intent.kind === 'add-enrolled' ? 'enrolled in' : 'waitlisted for'} ${intent.targetClass.name}`
          : intent.kind === 'move'
            ? `${intent.target.studentName} moved to ${pickedTargetClass?.name ?? 'new class'}`
            : intent.kind === 'waitlist'
              ? `${intent.target.studentName} waitlisted for ${pickedTargetClass?.name ?? 'class'}`
              : intent.kind === 'pause'
                ? `${intent.target.studentName} paused (${pauseStart} to ${pauseEnd})`
                : intent.kind === 'remove'
                  ? `${intent.target.studentName} updated (${lastDay > today ? 'leaving soon' : 'removed from class'})`
                  : intent.kind === 'trial-outcome'
                    ? `${intent.target.studentName} marked Previously Enrolled`
                    : `${intent.target.studentName} enrolled in ${intent.target.className}`;
        onSuccess({
          message: summaryLabel,
          fullness,
          undoLogId: intent.kind === 'move' ? undefined : response.body.entry?.id,
        });
        return;
      }
      if (response.body.error === 'pin_confirm_required') {
        requestIdRef.current = null;
      }
      setError(enrollmentErrorMessage(response.body.error));
    } catch {
      setError(enrollmentErrorMessage(undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      class="mima-enroll-sheet-backdrop"
      role="presentation"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        class="mima-enroll-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mima-enroll-sheet-title"
        data-testid="enrollment-action-sheet"
        onClick={(event) => event.stopPropagation()}
      >
        <div class="mima-enroll-sheet-head">
          <div>
            <h3 id="mima-enroll-sheet-title" tabIndex={-1} ref={titleRef}>{title}</h3>
            {target && <p class="mima-enroll-sheet-sub">{target.className} · {target.status}</p>}
          </div>
          <button type="button" class="mima-enroll-close" aria-label="Close" disabled={busy} onClick={onClose}>✕</button>
        </div>

        <form class="mima-enroll-form" onSubmit={handleConfirm}>
          {isAddMode && (
            <div class="mima-enroll-field-group">
              <label>
                Find student
                <input
                  type="search"
                  placeholder="Type a student name…"
                  value={studentQuery}
                  onInput={(event) => {
                    setStudentQuery(event.currentTarget.value);
                    setError(null);
                  }}
                />
              </label>
              {selectedStudent && (
                <p class="mima-enroll-selected-student">
                  Selected: <strong>{selectedStudent.name}</strong>
                </p>
              )}
              <div class="mima-enroll-chip-row" role="group" aria-label="Matching students" data-testid="enroll-student-options">
                {matchingStudents.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    class="mima-enroll-chip"
                    aria-pressed={selectedStudent?.id === s.id}
                    onClick={() => {
                      setSelectedStudent(s);
                      setError(null);
                      requestIdRef.current = null;
                    }}
                  >
                    {s.name}
                  </button>
                ))}
                {!matchingStudents.length && <span class="mima-enroll-hint">No matching students.</span>}
              </div>
              <label>
                First class day {currentDay ? `(${currentDay})` : ''}
                <input
                  type="date"
                  value={firstDay}
                  onInput={(event) => {
                    setFirstDay(event.currentTarget.value);
                    requestIdRef.current = null;
                  }}
                />
              </label>
            </div>
          )}

          {intent.kind === 'enroll' && (
            <div class="mima-enroll-field-group">
              <label>
                First class day {currentDay ? `(${currentDay})` : ''}
                <input
                  type="date"
                  value={firstDay}
                  onInput={(event) => {
                    setFirstDay(event.currentTarget.value);
                    requestIdRef.current = null;
                  }}
                />
              </label>
            </div>
          )}

          {(intent.kind === 'move' || intent.kind === 'waitlist') && (
            <div class="mima-enroll-field-group">
              <div class="mima-enroll-picker-block">
                <span class="mima-enroll-label">1. Choose day</span>
                <div class="mima-enroll-chip-row" role="group" aria-label="Class day" data-testid="enroll-day-chips">
                  {dayGroups.map((group) => (
                    <button
                      key={group.day}
                      type="button"
                      class="mima-enroll-chip"
                      aria-pressed={group.day === selectedDay}
                      data-day-chip={group.day}
                      onClick={() => selectDay(group.day)}
                    >
                      {group.day.slice(0, 3)}
                    </button>
                  ))}
                </div>
              </div>
              <div class="mima-enroll-picker-block">
                <span class="mima-enroll-label">2. Choose class</span>
                <div class="mima-enroll-class-options" role="group" aria-label={`Classes on ${selectedDay}`} data-testid="enroll-class-options">
                  {classesOnSelectedDay.map((cls) => {
                    const currentFullness = classFullnessFor(cls, today, 0);
                    return (
                      <button
                        key={cls.id}
                        type="button"
                        class="mima-enroll-class-option"
                        aria-pressed={cls.id === pickedTargetClass?.id}
                        data-class-option={cls.id}
                        onClick={() => selectTargetClass(cls)}
                      >
                        <span>{cls.name}</span>
                        <span class={currentFullness.overCapacity ? 'mima-enroll-option-cap mima-enroll-option-cap--amber' : 'mima-enroll-option-cap'}>
                          {currentFullness.label}
                        </span>
                      </button>
                    );
                  })}
                  {!classesOnSelectedDay.length && <p class="mima-enroll-hint">No other classes on this day.</p>}
                </div>
              </div>
              {intent.kind === 'move' && (
                <div class="mima-enroll-date-pair">
                  <label>
                    Last day in {target?.className} {currentDay ? `(${currentDay})` : ''}
                    <input
                      type="date"
                      value={lastDay}
                      data-testid="move-last-day"
                      onInput={(event) => {
                        setLastDay(event.currentTarget.value);
                        requestIdRef.current = null;
                      }}
                    />
                  </label>
                  <label>
                    First day in {pickedTargetClass?.name ?? 'new class'} {pickedTargetDay ? `(${pickedTargetDay})` : ''}
                    <input
                      type="date"
                      value={firstDay}
                      data-testid="move-first-day"
                      onInput={(event) => {
                        setFirstDay(event.currentTarget.value);
                        requestIdRef.current = null;
                      }}
                    />
                  </label>
                </div>
              )}
              {intent.kind === 'waitlist' && (
                <label>
                  Target start date {pickedTargetDay ? `(${pickedTargetDay})` : ''}
                  <input
                    type="date"
                    value={firstDay}
                    onInput={(event) => {
                      setFirstDay(event.currentTarget.value);
                      requestIdRef.current = null;
                    }}
                  />
                </label>
              )}
            </div>
          )}

          {intent.kind === 'pause' && (
            <div class="mima-enroll-field-group">
              <div class="mima-enroll-date-pair">
                <label>
                  Last class before pause {currentDay ? `(${currentDay})` : ''}
                  <input
                    type="date"
                    value={pauseStart}
                    data-testid="pause-start-input"
                    onInput={(event) => {
                      setPauseStart(event.currentTarget.value);
                      requestIdRef.current = null;
                    }}
                  />
                </label>
                <label>
                  First class back {currentDay ? `(${currentDay})` : ''}
                  <input
                    type="date"
                    value={pauseEnd}
                    data-testid="pause-end-input"
                    onInput={(event) => {
                      setPauseEnd(event.currentTarget.value);
                      requestIdRef.current = null;
                    }}
                  />
                </label>
              </div>
              <div class="mima-enroll-chip-row" role="group" aria-label="Hold spot option">
                <button
                  type="button"
                  class="mima-enroll-chip"
                  aria-pressed={holdSpot}
                  onClick={() => {
                    setHoldSpot(true);
                    requestIdRef.current = null;
                  }}
                >
                  Hold spot (Enrolled! - Paused)
                </button>
                <button
                  type="button"
                  class="mima-enroll-chip"
                  aria-pressed={!holdSpot}
                  onClick={() => {
                    setHoldSpot(false);
                    requestIdRef.current = null;
                  }}
                >
                  Release spot (Spot Not Held)
                </button>
              </div>
            </div>
          )}

          {intent.kind === 'remove' && (
            <div class="mima-enroll-field-group">
              <div class="mima-enroll-date-pair">
                <label>
                  Last class day {currentDay ? `(${currentDay})` : ''}
                  <input
                    type="date"
                    value={lastDay}
                    data-testid="remove-last-day"
                    onInput={(event) => {
                      setLastDay(event.currentTarget.value);
                      requestIdRef.current = null;
                    }}
                  />
                </label>
                <label>
                  Reason
                  <select
                    value={reason}
                    data-testid="remove-reason-select"
                    onChange={(event) => {
                      setReason(event.currentTarget.value as RemoveReason);
                      requestIdRef.current = null;
                    }}
                  >
                    {REMOVE_REASONS.map((item) => (
                      <option key={item.value} value={item.value}>{item.label}</option>
                    ))}
                  </select>
                </label>
              </div>
              <p class="mima-enroll-hint">
                {lastDay > today
                  ? 'Future last day: sets a Leaving Soon status so spots stay accurate without deleting any record.'
                  : 'Sets the Remove from Class status so Airtable updates rosters without deleting any record.'}
              </p>
            </div>
          )}

          {intent.kind === 'trial-outcome' && (
            <p class="mima-enroll-hint">
              Marks this trial as Previously Enrolled and keeps the record on file (records are never deleted).
            </p>
          )}

          {projectedClassFullness && (
            <div class="mima-enroll-fullness-row">
              <FullnessPill fullness={projectedClassFullness} prefix="After change" />
            </div>
          )}

          <DiffPreview diffs={diffs} />

          <div class="mima-enroll-pin-row">
            <label>
              Confirm with your 4-digit personal PIN
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]{4}"
                maxLength={4}
                autoComplete="off"
                placeholder="4-digit PIN"
                value={pin}
                data-testid="enroll-pin-input"
                onInput={(event) => {
                  const digits = event.currentTarget.value.replace(/\D/g, '').slice(0, 4);
                  setPin(digits);
                  setError(null);
                }}
              />
            </label>
          </div>

          {(validationError || error) && (
            <p class="mima-enroll-error" role="alert" data-testid="enroll-action-error">
              {error ?? validationError}
            </p>
          )}

          <div class="mima-enroll-sheet-footer">
            <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
            <button
              type="submit"
              class="mima-enroll-btn--confirm"
              data-testid="enroll-confirm-btn"
              disabled={busy || Boolean(validationError) || pin.length !== 4}
            >
              {busy ? 'Saving…' : 'Confirm'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function EnrollmentActionFeedbackBanner({
  outcome,
  session,
  onDismiss,
  onUndone,
  submitAction = postAdminEnrollmentAction,
}: {
  outcome: EnrollmentActionOutcome;
  session: AdminSession;
  onDismiss: () => void;
  onUndone: () => void;
  submitAction?: typeof postAdminEnrollmentAction;
}) {
  const [undoOpen, setUndoOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleUndo(event: Event) {
    event.preventDefault();
    if (!outcome.undoLogId || busy || pin.length !== 4) return;
    setBusy(true);
    setError(null);
    const submittedPin = pin;
    setPin('');
    try {
      const res = await submitAction(
        { action: 'undo', logId: outcome.undoLogId },
        createActionRequestId('undo'),
        submittedPin,
        session,
      );
      if (res.status === 200 && res.body.ok) {
        onUndone();
        return;
      }
      setError(enrollmentErrorMessage(res.body.error));
    } catch {
      setError(enrollmentErrorMessage(undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="mima-enroll-feedback" role="status" data-testid="enrollment-action-feedback">
      <div class="mima-enroll-feedback-main">
        <span><strong>Saved:</strong> {outcome.message}</span>
        {outcome.fullness && <FullnessPill fullness={outcome.fullness} prefix="Class fullness" />}
      </div>
      <div class="mima-enroll-feedback-actions">
        {outcome.undoLogId && !undoOpen && (
          <button type="button" class="mima-enroll-btn" onClick={() => setUndoOpen(true)}>Undo</button>
        )}
        <button type="button" class="mima-enroll-btn mima-enroll-btn--quiet" onClick={onDismiss}>Dismiss</button>
      </div>
      {undoOpen && (
        <form class="mima-enroll-undo-form" onSubmit={handleUndo}>
          <label>
            PIN to undo
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              autoComplete="off"
              value={pin}
              onInput={(event) => setPin(event.currentTarget.value.replace(/\D/g, '').slice(0, 4))}
            />
          </label>
          <button type="submit" disabled={busy || pin.length !== 4}>{busy ? 'Undoing…' : 'Confirm undo'}</button>
          <button type="button" disabled={busy} onClick={() => setUndoOpen(false)}>Cancel</button>
          {error && <p class="mima-enroll-error" role="alert">{error}</p>}
        </form>
      )}
    </div>
  );
}
