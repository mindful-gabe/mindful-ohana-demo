export function AdminStudentFilter({ value, onInput }: { value: string; onInput: (value: string) => void }) {
  return (
    <label class="mima-admin-student-filter">
      Find a student
      <span class="mima-admin-student-filter-input">
        <input type="search" placeholder="Student name" value={value} onInput={(event) => onInput(event.currentTarget.value)} />
      </span>
    </label>
  );
}
