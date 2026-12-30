import { MemberRole } from './entities/chat-member.entity';
import { GroupPolicy } from './entities/chat.entity';

export type GroupAction =
  | 'send'
  | 'editInfo'
  | 'addMember'
  | 'invite'
  | 'removeMember'
  | 'setRole'
  | 'settings'
  | 'delete';

export interface GroupPolicies {
  editInfoPolicy: GroupPolicy;
  addMemberPolicy: GroupPolicy;
  sendPolicy: GroupPolicy;
}

/** Who may do what in a group (architecture.md §10). The web app mirrors it to hide controls. */
export function can(
  action: GroupAction,
  role: MemberRole,
  group: GroupPolicies,
  target?: MemberRole,
): boolean {
  if (role === 'owner') {
    return true;
  }
  const admin = role === 'admin';
  switch (action) {
    case 'send':
      return admin || group.sendPolicy === 'all';
    case 'editInfo':
      return admin || group.editInfoPolicy === 'all';
    case 'addMember':
      return admin || group.addMemberPolicy === 'all';
    case 'invite':
      return admin;
    case 'removeMember':
      return admin && target === 'member';
    default:
      return false;
  }
}
