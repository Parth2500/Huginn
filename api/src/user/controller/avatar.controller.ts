import { Controller, Get, Header, Param, ParseIntPipe } from '@nestjs/common';
import { Avatar, Style } from '@dicebear/core';
import landscape from '@dicebear/styles/landscape.json';
import definition from '@dicebear/styles/notionists-neutral.json';

/** Notionists Neutral by Zoish, CC0 1.0. */
const style = new Style(definition);
/** Landscape, CC0 1.0: what a group with no photo gets. */
const groupStyle = new Style(landscape);

/**
 * The picture for someone without a photo, drawn here so no names or ids go to a third party.
 * Public, like uploaded photos: it depends on the number alone and says nothing about anyone.
 */
@Controller('avatars')
export class AvatarController {
  @Get(':id.svg')
  @Header('Content-Type', 'image/svg+xml')
  @Header('Cache-Control', 'public, max-age=604800')
  draw(@Param('id', ParseIntPipe) id: number): string {
    // Black line art: a soft background keeps it visible on the dark theme.
    return new Avatar(style, {
      seed: `${id}`,
      backgroundColor: ['#b6e3f4', '#c0aede', '#d1d4f9', '#ffd5dc', '#ffdfbf'],
    }).toString();
  }

  @Get('group/:id.svg')
  @Header('Content-Type', 'image/svg+xml')
  @Header('Cache-Control', 'public, max-age=604800')
  drawGroup(@Param('id', ParseIntPipe) id: number): string {
    return new Avatar(groupStyle, { seed: `${id}` }).toString();
  }
}
