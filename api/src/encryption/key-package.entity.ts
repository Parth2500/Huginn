import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Device } from './device.entity';

/**
 * A one-time MLS KeyPackage: someone else uses it to add this device to an encrypted chat. The row
 * stays after the package is handed out, so a repeated upload can't put it back.
 */
@Entity('key_package')
@Index('IDX_key_package_deviceId_hash', ['deviceId', 'hash'], { unique: true })
export class KeyPackage {
  @PrimaryGeneratedColumn({ primaryKeyConstraintName: 'PK_key_package' })
  id: number;

  @Column()
  deviceId: number;

  @ManyToOne(() => Device, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'deviceId',
    foreignKeyConstraintName: 'FK_key_package_device',
  })
  device?: Device;

  /** SHA-256 of the package. */
  @Column({ type: 'bytea' })
  hash: Buffer;

  /** Null once handed out or too old. */
  @Column({ type: 'bytea', nullable: true })
  package: Buffer | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
