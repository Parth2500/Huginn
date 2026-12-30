import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { User } from '../../user/entities/user.entity';
import { Chat } from './chat.entity';
import { GroupInvite } from './group-invite.entity';

/** Someone who followed an invite link and waits for an admin. Gone once they're in. */
@Entity('group_join_request')
export class GroupJoinRequest {
  @PrimaryColumn()
  chatId: number;

  @PrimaryColumn()
  userId: number;

  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chatId' })
  chat: Chat;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  /** The link they used last. */
  @Column()
  inviteId: number;

  @ManyToOne(() => GroupInvite, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'inviteId' })
  invite: GroupInvite;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** Turned down: the same link doesn't let them ask again, a new one does. */
  @Column({ type: 'timestamptz', nullable: true })
  declinedAt: Date | null;
}
