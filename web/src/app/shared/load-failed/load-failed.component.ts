import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from '../toast/toast.service';

/** For `@error` of a part that loads after the first screen: gone after an update, or offline. */
@Component({
  selector: 'app-load-failed',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoadFailedComponent {
  constructor() {
    inject(ToastService).error("Couldn't load this part of Huginn. Reload the page.");
  }
}
