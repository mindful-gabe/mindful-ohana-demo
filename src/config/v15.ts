// Feature defaults for attendance, check-in and coach tools.

export type AbsentRule =
  /** v1.5.1-dev default: only a record actually marked Absent (tap cycle or Attendance Completed). Blank never counts. */
  | 'marked-absent'
  /** Any record not marked Present counts as Absent. */
  | 'not-present'
  /** Not Present, and the class has started (or the roster is locked, or the date is past). */
  | 'not-present-after-class-start'
  /** Not Present, and the roster is locked (Attendance Completed) or the date is past. */
  | 'not-present-after-completed';

export type FifthWeekRule =
  /** A 5th Sunday in a month (29th–31st) counts as more of week 4. */
  | 'extends-week-4'
  /** A 5th Sunday counts as week 1 (the next month's cycle starts early). */
  | 'counts-as-week-1';

export const v15 = {
  /**
   * v1.5.3 launch (Gabe, 15 Nov 2026): attendance only. ON in the production build: sign-in,
   * roster, Present/Absent (and Coach mode / Attendance Completed, which only set those two).
   * Hides Coach view / Students' View details, the time clock, roster-change notices, the bell,
   * Add student and test tools. The mock demo build keeps it off so those stay testable.
   */
  attendanceOnly: import.meta.env.VITE_API_MODE === 'production',
  /**
   * Clock In Suggested screen after sign-in. Launch (Gabe, 15 Nov 2026): OFF in the production
   * build, so sign-in goes straight to the Student Check-in roster. Bring it back without a code
   * change: build with VITE_CLOCK_IN_SUGGESTED=true. Mock/demo builds keep it on.
   */
  clockInSuggested: import.meta.env.VITE_API_MODE === 'production' ? import.meta.env.VITE_CLOCK_IN_SUGGESTED === 'true' : true,
  /** Production: rows are live Airtable rows and may be written (Present/Absent only, server-enforced). */
  liveWrites: import.meta.env.VITE_API_MODE === 'production',
  /**
   * §18: Student check-in opens this many minutes before each class start (Hawaii time).
   * v1.8.5: 10, not 15. A locked roster also moves on at this point.
   */
  studentCheckInMinutesBeforeClass: 10,
  /**
   * Hide coach-only tools (Add student, time clock, Hours, the bell,
   * roster-change notices) in Student check-in and Attendance completed modes, as the
   * v9 mockups show. One flag; set false to keep them visible in every mode.
   */
  hideCoachToolsOutsideCoachMode: true,
  /** When a new check-in window opens, move the roster to that class's tab. */
  switchTabWhenCheckInOpens: true,
  /**
   * v1.14.7 (Gabe 20 Nov 2026 3:25 PM): the roster must NOT switch to the next class before these times (studio time).
   * `defaults` go by the class's order in the day (1st class 3:55 PM, 2nd 4:55 PM, later classes no hold); `byClass` sets one
   * class by its record id or its label ("Tue 4pm Samurai Squad"). Applies to the automatic switches only: a coach can
   * always tap another class.
   */
  rosterSwitchTimes: { defaults: ['15:55', '16:55'] as string[], byClass: {} as Record<string, string> },
  /**
   * v1.14.7: the planned curriculum shown in the end-of-day class evaluation, by class record id or label. Airtable has no
   * curriculum field yet (checked 20 Nov 2026: Classes has none), so this is empty and the step says "No planned curriculum on file".
   */
  classCurriculum: {} as Record<string, string>,
  /**
   * v1.6.1 (Gabe, 16 Nov): false, so "Mark attendance completed" and the lock also work on past
   * and future dates (closing out a day without marking unknowns Absent). Past-date edits still
   * need the coach PIN; future rosters stay view-only.
   */
  modesApplyToTodayOnly: false,
  /** v1.6.1: Coach mode (after the coach PIN) ends after this many minutes with no taps. */
  coachModeIdleMinutes: 5,
  /** v1.6.1: lock keys older than this many days are dropped from this iPad's storage. */
  keepLocksForDays: 120,
  /**
   * Before the day's first check-in window opens, the roster is still in Student mode.
   * true = students may already tap Present; false = taps wait for the window.
   */
  allowStudentTapsBeforeWindow: true,
  /** Which PIN switches to Coach mode and unlocks a completed roster. TEST code 1234. */
  coachModePinRole: 'coach' as const,
  /** Mode pill wording (§18 open item: confirm final wording). */
  modeLabels: {
    student: 'Student Check-in',
    coach: 'Coach Check-in',
    locked: 'Attendance Completed · Locked',
    /** v1.6.0: the always-visible bottom button (no checkmark icon). */
    complete: 'Mark attendance completed',
  },
  /** Keep a completed roster locked across a reload of the app (this iPad only, TEST). */
  persistLocksOnThisIpad: true,

  /** §19: what counts as an Absent record for "Check in on Student (why absent?)". */
  absentRule: 'marked-absent' as AbsentRule,
  /** v1.5.1-dev: Attendance Completed also turns blank staff cards (coaches, assistants) into Absent. */
  completeMarksStaffAbsent: false,
  /** A 5th Sunday of the month. */
  fifthWeekRule: 'extends-week-4' as FifthWeekRule,

  /** Suggest as Enrollment choices (attendance_detail option names). */
  suggestOptions: [
    { detail: 'Make Up', label: 'Make-up' },
    { detail: 'Trial', label: 'Trial' },
    { detail: 'Drop In', label: 'Drop-in' },
  ],
  /** A Trial suggestion also drafts an "Invite to Join Class" parent text (draft only). */
  trialCreatesInviteDraft: true,
  /** Check in on Student (why absent?) drafts the "we miss you" text (draft only). */
  checkInCreatesDraft: true,
  /** Never true in TEST: approving a draft only marks it approved. */
  approveSends: false as const,

  // ---- v1.5.1-dev launch settings (Gabe, Nov 15: reliable attendance first) ----
  /** Every open / sign-in lands in Student check-in: Coach mode is never restored. */
  signInOpensStudentCheckIn: true,
  /** Sign-in also clears today's Attendance Completed locks on this iPad (so it truly opens in Student check-in). */
  signInClearsLocks: false, // Gabe, Nov 15: completed classes stay locked after a restart or re-sign-in
  /**
   * v1.5.3-dev: after Attendance Completed, jump to the next class slot at once. v1.8.5: OFF. The roster
   * stays on the locked class and moves to the next class when its check-in opens (10 minutes before); if that
   * window is already open when the class is completed, it moves right away. The last class of the day stays locked.
   */
  autoAdvanceAfterComplete: false,
  /** v1.6.0 (Gabe, 16 Nov): no automatic unlock. A completed class stays locked until Coach unlock (PIN). */
  lockUnlockRule: 'manual' as const,

  /** Non-launch features, OFF until rock-solid. Flip to true to demo. */
  features: {
    /** Membership section in Coach view (needs the proposed Memberships table; mock only today). */
    membership: true, // v1.14.18 (Gabe 22 Nov: flags on unless risky). Demo / mock build only.
    /** Membership pop-up listing every enrollment (only when `membership` is on). */
    membershipPopup: true,
    /** Suggest as Enrollment (Make-up / Trial / Drop-in) and the Trial "Invite to Join Class" draft. */
    suggestAsEnrollment: true, // demo build only; production has no Suggest-as-enrollment write
    /** Check in on Student (why absent?): enabled only on Absent; drafts into v1.4.9's approval queue (bell). Approve never sends. ON: simple and tested. */
    checkInWhyAbsent: true,
    /** v1.11.0: coach clock in / out tile. Real only when the time clock is on (not the attendance-only build); greyed "Coming soon" otherwise. */
    coachClockIn: import.meta.env.VITE_API_MODE !== 'production',
    /** v1.11.0: "My hours" contractor statement (payroll phase 1). Not built into this branch yet: greyed "Coming soon". */
    payrollStatement: false,
  },
};
