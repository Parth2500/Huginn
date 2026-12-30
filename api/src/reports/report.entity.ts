import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Chat } from '../chat/entities/chat.entity';
import { User } from '../user/entities/user.entity';

export const REPORT_REASONS = [
  'spam',
  'harassment',
  'impersonation',
  'harmful',
  'other',
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_OUTCOMES = ['acted', 'dismissed'] as const;
export type ReportOutcome = (typeof REPORT_OUTCOMES)[number];

/** A copy, so that deleting the message afterwards doesn't take it away from the moderators. */
export interface ReportedMessage {
  id: number;
  sentAt: string;
  sender: { id: number | null; username: string | null };
  text: string;
  /** False when only the reporter's device could read it (an encrypted chat). */
  verified: boolean;
}

/** Someone told the moderators about a person or a group (product-spec.md §5.3). */
@Entity('report')
@Index(['closedAt', 'id'])
export class Report {
  @PrimaryGeneratedColumn()
  id: number;

  /** Never shown to the reported person. Null once the reporter's account is gone. */
  @Column({ type: 'int', nullable: true })
  reporterId: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'reporterId' })
  reporter: User | null;

  /** The person reported; null when it's a group. */
  @Column({ type: 'int', nullable: true })
  personId: number | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'personId' })
  person: User | null;

  /** The group reported, or the group that the reported messages are from. */
  @Column({ type: 'int', nullable: true })
  groupId: number | null;

  @ManyToOne(() => Chat, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'groupId' })
  group: Chat | null;

  @Column({ type: 'varchar', length: 20 })
  reason: ReportReason;

  @Column({ type: 'varchar', length: 500, nullable: true })
  note: string | null;

  @Column({ type: 'jsonb' })
  messages: ReportedMessage[];

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ type: 'int', nullable: true })
  closedById: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'closedById' })
  closedBy: User | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  outcome: ReportOutcome | null;
}

/** People who may read reports. Whoever runs the server chooses them (src/moderators.ts). */
@Entity('moderator')
export class Moderator {
  @PrimaryColumn()
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;
}
