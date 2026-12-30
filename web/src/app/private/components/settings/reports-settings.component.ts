import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { ToastService } from 'src/app/shared/toast/toast.service';
import { dayAndTime } from '../../helpers/time-words';
import { REPORT_REASONS, Report, ReportOutcome, ReportsService } from '../../services/reports.service';

/** What people reported, for this server's moderators only (product-spec.md §5.3). */
@Component({
  selector: 'app-reports-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./settings-rows.scss', './reports-settings.component.scss'],
  template: `
    <section aria-labelledby="reports-title">
      <h3 #heading id="reports-title" tabindex="-1">{{ closed() ? 'Closed reports' : 'Open reports' }}</h3>
      <div class="tabs" role="group" aria-label="Which reports">
        <button type="button" class="btn btn-secondary" [attr.aria-pressed]="!closed()" (click)="show(false)">Open</button>
        <button type="button" class="btn btn-secondary" [attr.aria-pressed]="closed()" (click)="show(true)">Closed</button>
      </div>
      @if (reports(); as list) {
        @if (list.length) {
          <ul class="rows" aria-labelledby="reports-title">
            @for (report of list; track report.id) {
              <li class="report">
                <p class="name">{{ about(report) }}</p>
                <p class="detail">{{ reasonOf(report) }} · {{ when(report.createdAt) }} · from {{ report.reporter ? '@' + report.reporter.username : 'a deleted account' }}</p>
                @if (report.note) {
                  <p class="words">{{ report.note }}</p>
                }
                @for (message of report.messages; track message.id) {
                  <figure>
                    <blockquote>{{ message.text }}</blockquote>
                    <figcaption>{{ message.sender.username ? '@' + message.sender.username : 'Deleted account' }}, {{ when(message.sentAt) }}@if (!message.verified) {. From an encrypted chat: these words come from the reporter and can't be checked}</figcaption>
                  </figure>
                }
                @if (report.closed; as end) {
                  <p class="detail">{{ end.outcome === 'acted' ? 'Handled' : 'Dismissed' }}{{ end.by ? ' by @' + end.by.username : '' }} · {{ when(end.at) }}</p>
                } @else {
                  <div class="buttons">
                    <button type="button" class="btn btn-secondary" (click)="close(report, 'acted')" [disabled]="busy()"
                      [attr.aria-label]="'Mark as handled: ' + about(report)">Mark as handled</button>
                    <button type="button" class="btn btn-quiet" (click)="close(report, 'dismissed')" [disabled]="busy()"
                      [attr.aria-label]="'Dismiss: ' + about(report)">Dismiss</button>
                  </div>
                }
              </li>
            }
          </ul>
          @if (hasMore()) {
            <button type="button" class="btn btn-secondary start" (click)="load(true)" [disabled]="busy()">Show more</button>
          }
        } @else {
          <p class="note" role="status">{{ closed() ? 'No closed reports yet.' : 'Nothing to look at. New reports show up here.' }}</p>
        }
      } @else if (failed()) {
        <p class="note" role="status">Couldn't load the reports. Check your connection.</p>
        <button type="button" class="btn btn-secondary start" (click)="load()">Try again</button>
      } @else {
        <p class="note" role="status">Loading reports…</p>
      }
      <p class="note">You see only what was sent with a report, never the rest of a chat.</p>
    </section>
  `,
})
export class ReportsSettingsComponent implements OnInit {
  private readonly service = inject(ReportsService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  /** One fewer is waiting. */
  readonly handled = output<void>();

  readonly reports = signal<Report[] | null>(null);
  readonly closed = signal(false);
  readonly hasMore = signal(false);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly when = (iso: string) => dayAndTime(iso);

  ngOnInit() {
    void this.load();
  }

  show(closed: boolean) {
    if (closed !== this.closed()) {
      this.closed.set(closed);
      void this.load();
    }
  }

  async load(more = false) {
    const closed = this.closed();
    const known = more ? (this.reports() ?? []) : [];
    if (!more) {
      this.reports.set(null);
      this.failed.set(false);
    }
    this.busy.set(true);
    try {
      const page = await this.service.list(closed, known.at(-1)?.id);
      if (closed === this.closed()) {
        this.reports.set([...known, ...page.reports]);
        this.hasMore.set(page.hasMore);
      }
    } catch {
      if (more) {
        this.toast.error("Couldn't load more reports. Try again.");
      } else if (closed === this.closed()) {
        this.failed.set(true);
      }
    } finally {
      this.busy.set(false);
    }
  }

  async close(report: Report, outcome: ReportOutcome) {
    this.busy.set(true);
    const error = await this.service.close(report.id, outcome);
    this.busy.set(false);
    if (error) {
      this.toast.error(error);
      return;
    }
    this.reports.update((list) => list!.filter((r) => r.id !== report.id));
    this.handled.emit();
    this.toast.show(outcome === 'acted' ? 'Marked as handled.' : 'Report dismissed.');
    // The row and its buttons are gone: keep the keyboard here.
    afterNextRender(() => this.heading().nativeElement.focus(), { injector: this.injector });
  }

  about(report: Report): string {
    const group = report.group && `“${report.group.title}”`;
    if (report.person) {
      return `@${report.person.username}${group ? ` in ${group}` : ''}`;
    }
    return group || 'A deleted group';
  }

  reasonOf(report: Report): string {
    return REPORT_REASONS.find((r) => r.id === report.reason)!.label;
  }
}
