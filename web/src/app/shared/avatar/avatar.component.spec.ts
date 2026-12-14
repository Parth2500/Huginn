import { TestBed } from '@angular/core/testing';
import { AvatarComponent } from './avatar.component';

describe('AvatarComponent', () => {
  const render = (inputs: Record<string, unknown>) => {
    const fixture = TestBed.createComponent(AvatarComponent);
    for (const [key, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(key, value);
    }
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };

  it('shows the drawn picture when there is no photo, on the person’s tone', () => {
    const el = render({ user: { Id: 2, username: 'sam', displayName: 'Sam Rivera' } });
    expect(el.querySelector('img')?.getAttribute('src')).toBe('/api/avatars/2.svg');
    expect(el.classList).toContain('avatar');
    expect(el.classList).toContain('tone-2');
  });

  it('falls back to initials when the picture cannot load, or there is no id yet', () => {
    const fixture = TestBed.createComponent(AvatarComponent);
    fixture.componentRef.setInput('user', { Id: 2, username: 'sam', displayName: 'Sam Rivera' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector('img')!.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(el.textContent?.trim()).toBe('SR');

    fixture.componentRef.setInput('user', { Id: 3, username: 'kim' });
    fixture.detectChanges();
    expect(el.querySelector('img')?.getAttribute('src')).toBe('/api/avatars/3.svg');

    expect(render({ user: { username: 'sam' } }).textContent?.trim()).toBe('SA');
  });

  it('shows the photo when there is one, and the presence dot when online', () => {
    const el = render({ user: { Id: 2, username: 'sam', avatarUrl: '/api/uploads/avatars/2-a.webp' }, online: true, size: 'sm' });
    expect(el.querySelector('img')?.getAttribute('src')).toBe('/api/uploads/avatars/2-a.webp');
    expect(el.classList).toContain('online');
    expect(el.classList).toContain('sm');
  });
});
