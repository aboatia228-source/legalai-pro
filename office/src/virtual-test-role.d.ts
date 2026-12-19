declare module 'virtual:legalai-test-role-entry' {
  export type TestRoleEntry = { marker: string; uid: string; role: string; name: string; branchId: string } | null;
  export const roleEntry: TestRoleEntry;
}
