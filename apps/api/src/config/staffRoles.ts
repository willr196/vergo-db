/**
 * The roles a person can apply for on /work/apply and pick on their /staff
 * profile. One list, so what they applied with ticks the same boxes later.
 * `id` is the form field's id; `note` sits beside the label. Admin filters
 * group older spellings under these names (services/roleGroups.ts).
 */
export const STAFF_ROLES = [
  { name: 'Waiting staff', id: 'waiting' },
  { name: 'Bar staff', id: 'bar' },
  { name: 'Cocktail specialists', id: 'cocktail' },
  { name: 'Baristas', id: 'barista' },
  { name: 'Kitchen porters', id: 'kp' },
  { name: 'Runners', id: 'runner' },
  { name: 'Hosts and front of house', id: 'host' },
  { name: 'Chefs and cooks', id: 'chef' },
  { name: 'Event supervisors', id: 'supervisor' },
  { name: 'Event managers', id: 'manager' },
  { name: 'Set-up and pack-down crew', id: 'crew' },
  { name: 'Themed staff and scare actors', id: 'themed' },
  { name: 'Cleaners', id: 'cleaner' },
  { name: 'Security', id: 'security', note: 'SIA licence' },
] as const;

export type StaffRoleName = (typeof STAFF_ROLES)[number]['name'];
export const STAFF_ROLE_NAMES = STAFF_ROLES.map((r) => r.name) as unknown as readonly [StaffRoleName, ...StaffRoleName[]];
