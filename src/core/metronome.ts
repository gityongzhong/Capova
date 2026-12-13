// 节拍器：Web Audio 前瞻调度（setInterval 只负责"排程"，时间轴交给 AudioContext）
// 桌面端能稳到毫秒，不会因为主线程渲染掉帧而漂移。

export class Metronome {
  bpm = 72;
  beatsPerBar = 4;
  onBeat: ((beat: number) => void) | null = null;
  running = false;

  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private nextTime = 0;
  private beat = 0;
  private readonly lookahead = 0.12;

  private ensureCtx(): AudioContext {
    if (!this.ctx) this.ctx = new AudioContext();
    return this.ctx;
  }

  private click(time: number, accent: boolean) {
    const ctx = this.ensureCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.value = accent ? 1760 : 1180;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.22 : 0.12, time + 0.001);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
    osc.connect(gain).connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.06);
  }

  private schedule = () => {
    const ctx = this.ensureCtx();
    while (this.nextTime < ctx.currentTime + this.lookahead) {
      const accent = this.beat === 0;
      this.click(this.nextTime, accent);
      const b = this.beat;
      const delay = Math.max(0, (this.nextTime - ctx.currentTime) * 1000);
      window.setTimeout(() => this.onBeat?.(b), delay);
      this.nextTime += 60 / this.bpm;
      this.beat = (this.beat + 1) % this.beatsPerBar;
    }
  };

  async start() {
    const ctx = this.ensureCtx();
    if (ctx.state === "suspended") await ctx.resume();
    this.running = true;
    this.beat = 0;
    this.nextTime = ctx.currentTime + 0.06;
    this.schedule();
    this.timer = window.setInterval(this.schedule, 25);
  }

  stop() {
    this.running = false;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.onBeat?.(-1);
  }

  toggle() {
    if (this.running) this.stop();
    else void this.start();
  }
}
