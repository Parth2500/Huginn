import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Chat } from 'src/chat/entities/chat.entity';

/** Which device moved a group on from each epoch. A device that got no answer asks again with its requestId. */
@Entity('mls_commit')
@Index('IDX_mls_commit_chatId_requestId', ['chatId', 'requestId'], {
  unique: true,
})
export class MlsCommit {
  @PrimaryColumn({ primaryKeyConstraintName: 'PK_mls_commit' })
  chatId: number;

  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'chatId',
    foreignKeyConstraintName: 'FK_mls_commit_chat',
  })
  chat?: Chat;

  /** The epoch the commit was made in. */
  @PrimaryColumn({ primaryKeyConstraintName: 'PK_mls_commit' })
  epoch: number;

  /** Not a reference: the record outlives the device. */
  @Column()
  deviceId: number;

  @Column({ type: 'uuid' })
  requestId: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
