import {
  Column,
  Entity,
  Index,
  OneToOne,
  JoinColumn,
  PrimaryColumn,
} from 'typeorm';
import { Chat } from 'src/chat/entities/chat.entity';

/** The MLS group behind an encrypted chat. A chat with a row here is encrypted, for good. */
@Entity('mls_group')
export class MlsGroup {
  @PrimaryColumn({ primaryKeyConstraintName: 'PK_mls_group' })
  chatId: number;

  @OneToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chatId', foreignKeyConstraintName: 'FK_mls_group_chat' })
  chat?: Chat;

  /** The group's id inside MLS, chosen by the device that made it. */
  @Index('IDX_mls_group_groupId', { unique: true })
  @Column({ type: 'uuid' })
  groupId: string;

  /** Goes up by one with every accepted commit. */
  @Column()
  epoch: number;

  /**
   * Goes up whenever someone joins or leaves the chat. A group's messages name the version they
   * were encrypted for, so none is taken that was made for people who have left.
   */
  @Column({ default: 1 })
  membersVersion: number;

  /** The MLS GroupInfo of this epoch: what a device needs to join by itself. */
  @Column({ type: 'bytea', select: false })
  groupInfo: Buffer;
}
