export interface StudentProfileSummaryData {
  rank: string;
  classes: string[];
  guardians: string[] | null;
  memberships: { id: string; name: string; status: string | null }[] | null;
}
