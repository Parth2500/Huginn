import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

export type CallState = 'ringing' | 'active' | 'ended';
export type CallReason =
  'completed' | 'declined' | 'missed' | 'busy' | 'failed';

/** One audio call between two people in a direct chat (docs/superpowers/specs/2026-12-15-one-to-one-calls-design.md). */
@Entity('call')
export class Call {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  chatId: number;

  @Column()
  callerId: number;

  @Column()
  calleeId: number;

  @Column({ type: 'varchar', length: 8, default: 'ringing' })
  state: CallState;

  @Column({ type: 'varchar', length: 10, nullable: true })
  reason: CallReason | null;

  @CreateDateColumn({ type: 'timestamptz' })
  startedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  answeredAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  endedAt: Date | null;
}
