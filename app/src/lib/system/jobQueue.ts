// DARKLINK — طابور شغل: إشعارات وصور وأفعال خلفية تتنفذ
// بالترتيب، من غير تكرار، وبإعادة محاولة هادية عند الفشل.
export type Job = {
  id: string;
  kind: string;
  priority: number;
  attempts: number;
  run: () => Promise<void>;
};

export function retryDelayMs(attempt: number): number {
  // 1s, 2s, 4s... بسقف 30 ثانية، عشان ما نضغطش السيرفر.
  return Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1));
}

export class JobQueue {
  jobs: Job[] = [];
  ids = new Set<string>();
  maxAttempts: number;
  constructor(maxAttempts = 3) { this.maxAttempts = maxAttempts; }

  enqueue(job: Omit<Job, 'attempts'>): boolean {
    if (this.ids.has(job.id)) return false;
    this.ids.add(job.id);
    this.jobs.push({ ...job, attempts: 0 });
    this.jobs.sort((a, b) => b.priority - a.priority);
    return true;
  }

  get size(): number {
    return this.jobs.length;
  }

  async processAll(
    sleep: (ms: number) => Promise<void> = async () => {},
  ): Promise<{ done: number; failed: number }> {
    let done = 0;
    let failed = 0;
    while (this.jobs.length > 0) {
      const job = this.jobs.shift() as Job;
      try {
        await job.run();
        done += 1;
        this.ids.delete(job.id);
      } catch {
        job.attempts += 1;
        if (job.attempts < this.maxAttempts) {
          await sleep(retryDelayMs(job.attempts));
          this.jobs.unshift(job);
        } else {
          failed += 1;
          this.ids.delete(job.id);
        }
      }
    }
    return { done, failed };
  }
}
