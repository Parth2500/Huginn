import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Chat } from 'src/chat/entities/chat.entity';
import { Device } from './device.entity';

/** An MLS Welcome waiting for a device, kept until the device says it joined. */
@Entity('mls_welcome')
export class MlsWelcome {
  @PrimaryColumn({ primaryKeyConstraintName: 'PK_mls_welcome' })
  deviceId: number;

  @ManyToOne(() => Device, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'deviceId',
    foreignKeyConstraintName: 'FK_mls_welcome_device',
  })
  device?: Device;

  @PrimaryColumn({ primaryKeyConstraintName: 'PK_mls_welcome' })
  chatId: number;

  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'chatId',
    foreignKeyConstraintName: 'FK_mls_welcome_chat',
  })
  chat?: Chat;

  @Column({ type: 'bytea' })
  welcome: Buffer;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
