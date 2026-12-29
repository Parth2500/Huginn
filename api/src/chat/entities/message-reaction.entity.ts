import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { User } from '../../user/entities/user.entity';
import { Message } from './message.entity';

/** One person's reaction to a message; choosing another emoji replaces it (product-spec.md §10). */
@Entity('message_reaction')
@Index('message_reaction_user', ['userId'])
export class MessageReaction {
  @PrimaryColumn()
  messageId: number;

  @PrimaryColumn()
  userId: number;

  @ManyToOne(() => Message, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'messageId' })
  message: Message;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  /** One emoji. The longest are ten code points. */
  @Column({ type: 'varchar', length: 32 })
  emoji: string;

  /**
   * Made while the other person in a direct chat had blocked you: only you see it, so you aren't
   * told about the block and they aren't bothered.
   */
  @Column({ type: 'boolean', default: false })
  private: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
