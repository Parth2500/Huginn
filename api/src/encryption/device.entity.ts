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

/**
 * One installed app or browser profile that holds encryption keys. It outlives its sessions: the
 * keys stay on the device, so signing in there again takes the same row back. The id is an integer
 * because the MLS library only accepts one in a client id.
 */
@Entity('device')
@Index('IDX_device_userId_secretHash', ['userId', 'secretHash'], {
  unique: true,
})
export class Device {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_device' })
  id: number;

  @Column()
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId', foreignKeyConstraintName: 'FK_device_user' })
  user?: User;

  /** SHA-256 of a random secret only that install knows: proof that it is the same one. */
  @Column({ type: 'char', length: 64 })
  secretHash: string;

  /** Null while nobody is signed in on the device. A session has at most one device. */
  @Index('IDX_device_sessionId', { unique: true })
  @Column({ type: 'uuid', nullable: true })
  sessionId: string | null;

  @ManyToOne(() => Session, { onDelete: 'SET NULL' })
  @JoinColumn({
    name: 'sessionId',
    foreignKeyConstraintName: 'FK_device_session',
  })
  session?: Session | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
