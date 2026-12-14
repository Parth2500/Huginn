import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Session } from 'src/auth/session.entity';
import { User } from 'src/user/entities/user.entity';

/** One Android install's FCM token, removed with the session that registered it. */
@Entity('device_token')
export class DeviceToken {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_device_token' })
  id: number;

  @Index('IDX_device_token_userId')
  @Column()
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'userId',
    foreignKeyConstraintName: 'FK_device_token_user',
  })
  user: User;

  @Index('IDX_device_token_sessionId')
  @Column({ type: 'uuid' })
  sessionId: string;

  @ManyToOne(() => Session, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'sessionId',
    foreignKeyConstraintName: 'FK_device_token_session',
  })
  session: Session;

  @Index('IDX_device_token_token', { unique: true })
  @Column({ type: 'varchar', length: 4096 })
  token: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
