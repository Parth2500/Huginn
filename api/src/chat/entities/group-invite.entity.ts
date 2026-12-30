import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../../user/entities/user.entity';
import { Chat } from './chat.entity';

/** A link that lets anyone signed in join a group (product-spec.md §4.9). */
@Entity('group_invite')
export class GroupInvite {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column()
  chatId: number;

  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chatId' })
  chat: Chat;

  /** The secret in the link. Kept readable, because admins copy the link again later. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 32 })
  code: string;

  @Column({ type: 'int', nullable: true })
  createdById: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'createdById' })
  createdBy: User | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** Null: works until it's revoked. */
  @Column({ type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ type: 'boolean', default: false })
  needsApproval: boolean;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  /** How many people joined with it. */
  @Column({ type: 'int', default: 0 })
  joins: number;
}
