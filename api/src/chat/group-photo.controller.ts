import {
  BadRequestException,
  Controller,
  Delete,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomBytes } from 'crypto';
import { mkdir, writeFile } from 'fs/promises';
import { join } from 'path';
import { RequestModel } from 'src/middleware/auth.middleware';
import {
  AVATAR_DIR,
  AVATAR_MAX_BYTES,
  imageExtension,
  removeAvatarFile,
  UploadedImage,
} from 'src/user/controller/user.controller';
import { ChatRuleError } from './chats.service';
import { GroupsService } from './groups.service';

/** The group photo, with the same rules as profile photos. Everything else goes over the socket. */
@Controller('chats/:chatId/photo')
export class GroupPhotoController {
  constructor(private readonly groups: GroupsService) {}

  @Post()
  @HttpCode(204)
  @UseInterceptors(
    FileInterceptor('avatar', { limits: { fileSize: AVATAR_MAX_BYTES } }),
  )
  async upload(
    @Param('chatId', ParseIntPipe) chatId: number,
    @UploadedFile() file: UploadedImage,
    @Req() req: RequestModel,
  ) {
    const ext = file && imageExtension(file.buffer);
    if (!ext) {
      throw new BadRequestException(
        'Upload a JPEG, PNG or WebP image under 512 KB.',
      );
    }
    await mkdir(AVATAR_DIR, { recursive: true });
    const name = `group-${chatId}-${randomBytes(8).toString('hex')}.${ext}`;
    await writeFile(join(AVATAR_DIR, name), file.buffer);
    const url = `/api/uploads/avatars/${name}`;
    try {
      await this.set(req.user.Id, chatId, url);
    } catch (error) {
      await removeAvatarFile(url);
      throw error;
    }
  }

  @Delete()
  @HttpCode(204)
  async remove(
    @Param('chatId', ParseIntPipe) chatId: number,
    @Req() req: RequestModel,
  ) {
    await this.set(req.user.Id, chatId, null);
  }

  private async set(userId: number, chatId: number, url: string | null) {
    let old: string | null = null;
    try {
      const change = await this.groups.setPhoto(
        userId,
        chatId,
        url,
        (previous) => (old = previous),
      );
      this.groups.changed.next(change);
    } catch (error) {
      if (error instanceof ChatRuleError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
    await removeAvatarFile(old);
  }
}
