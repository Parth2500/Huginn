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
import { Message } from './message.entity';

/** A message someone kept for later (product-spec.md §10). Nobody else can tell. */
@Entity('saved_message')
@Index('saved_message_once', ['userId', 'messageId'], { unique: true })
@Index('saved_message_list', ['userId', 'id'])
@Index('saved_message_message', ['messageId'])
export class SavedMessage {
  /** Grows with every save, so the list pages by it, newest first. */
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  userId: number;

  @Column()
  messageId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @ManyToOne(() => Message, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'messageId' })
  message: Message;

  @CreateDateColumn({ type: 'timestamptz' })
  savedAt: Date;
}
