import * as THREE from 'three';

// ---------------------------------------------------------------------------
// 소리
//
// 이 작품에서 제일 오래 비어 있던 감각이다. 패스스루 너머로 진짜 벽이 보이고
// 거기서 벌레가 기어 나오는데 방은 조용하다 — 그러면 보는 쪽은 그게 화면에
// 그려진 것임을 한순간도 잊지 않는다. 짜부러뜨렸을 때 아무 소리도 안 나면
// 때린 게 아니라 지운 것이 된다.
//
// ── 파일을 쓰지 않는다 ──
//
// 효과음 파일을 받아다 넣는 게 보통이지만 여기서는 코드로 굽는다. 이유가
// 셋이다. 첫째, 이 작품은 받아야 할 에셋이 하나도 없다(지오메트리도 전부
// 코드다) — 헤드셋 브라우저에서 주소만 치면 바로 뜨는 게 장점이고, 오디오
// 파일 몇 개로 그걸 깨고 싶지 않다. 둘째, 라이선스가 붙은 파일을 포트폴리오
// 저장소에 넣고 싶지 않다. 셋째, 껍질이 바스러지는 소리는 '짧은 잡음 여러
// 번'이라 만들기도 쉽다.
//
// ── 자리가 있는 소리다 ──
//
// 오른쪽 벽에서 기어 나온 놈을 오른손으로 잡았으면 소리도 오른쪽에서 나야
// 한다. XR에서는 이게 특히 크다 — 머리를 돌리면 소리도 같이 돌아야 그 자리에
// 진짜로 있는 것이 된다. 그래서 전부 PositionalAudio로 낸다.
//
// ── 소리는 제스처 뒤에 깨어난다 ──
//
// 브라우저는 사용자가 뭔가 누르기 전에는 소리를 내 주지 않는다(자동재생
// 정책). AudioContext는 suspended로 태어나고, resume()을 사용자 제스처
// 안에서 불러야 열린다. 그래서 'AR 시작' 버튼에 걸어 둔다.
// ---------------------------------------------------------------------------

export interface Sounds {
  /** 짜부러지는 소리. 껍질이 바스러지고 속이 터진다. */
  crunch(at: THREE.Vector3): void;
  /** 뜯어지는 소리. 질기게 버티다 끊어진다. */
  rip(at: THREE.Vector3): void;
  /** 뭔가 떨어져 닿는 소리. 세기는 0~1. */
  tap(at: THREE.Vector3, strength?: number): void;
  /**
   * 한 마리가 지금 내고 있는 기어다니는 소리.
   *
   * 매 프레임 부른다. 멎은 놈은 speed 0으로 주면 조용해진다.
   *
   * @param index 마리 번호. 자리가 마리마다 하나씩 따로 있다.
   * @param at 그 놈이 있는 자리(월드)
   * @param speed 지금 걷는 빠르기(m/s)
   */
  rustle(index: number, at: THREE.Vector3, speed: number): void;
  /** 사용자 제스처 안에서 부른다. 이게 없으면 영영 소리가 안 난다. */
  resume(): void;
  setOn(on: boolean): void;
  isOn(): boolean;
  /** [미리보기 전용] 깨어 있는지, 지금 몇 자리가 울리는지. */
  state(): { 상태: string; 켬: boolean; 울리는중: number; 기어다님: number };
}

/** 한 번에 낼 수 있는 소리의 수. 넘치면 제일 오래된 것을 끊는다. */
const VOICES = 8;
/** 소리마다 조금씩 다른 판을 몇 벌 구워 둘지. 같은 판이 반복되면 기계가 된다. */
const VARIANTS = 3;
/** 이 거리 안에서는 제 크기로 들린다(m). 밖으로는 거리에 반비례해 준다. */
const NEAR = 0.3;
/** 이 빠르기면 기어다니는 소리가 제 크기로 난다(m/s). 최고 속력의 반쯤. */
const RUSTLE_FULL = 0.25;
/** 기어다니는 소리의 최대 크기. 한 방 소리보다 한참 작아야 한다. */
const RUSTLE_GAIN = 0.45;
/** 이 안에 같은 소리가 또 오면 겹친 것으로 친다(초). */
const CROWD_WINDOW = 0.07;
/** 한 번에 이보다 많이 겹치면 나머지는 거른다. */
const CROWD_MAX = 3;

/**
 * 한 극점 저역 통과. 계수가 클수록 고음이 깎인다.
 *
 * 진짜 필터를 쓰려면 노드를 엮어야 하는데, 판을 굽는 동안에는 그냥 샘플을
 * 훑는 게 빠르고 짧다. 소리의 '재질'은 이 한 줄에서 거의 다 나온다 —
 * 마른 소리와 젖은 소리의 차이가 결국 고음이 남았느냐다.
 */
function lowpass(data: Float32Array, k: number): void {
  let last = 0;
  for (let i = 0; i < data.length; i += 1) {
    last += (data[i] - last) * k;
    data[i] = last;
  }
}

/** 한 극점 고역 통과. 저음을 빼서 '딱' 하는 쪽만 남긴다. */
function highpass(data: Float32Array, k: number): void {
  let last = 0;
  let prev = 0;
  for (let i = 0; i < data.length; i += 1) {
    const x = data[i];
    last = k * (last + x - prev);
    prev = x;
    data[i] = last;
  }
}

/** 끝에서 0으로 수렴시킨다. 안 하면 판이 끊기며 '툭' 소리가 덧난다. */
function fadeOut(data: Float32Array, samples: number): void {
  const from = Math.max(0, data.length - samples);
  for (let i = from; i < data.length; i += 1) {
    data[i] *= (data.length - i) / (data.length - from);
  }
}

function normalize(data: Float32Array, peak: number): void {
  let most = 0;
  for (let i = 0; i < data.length; i += 1) most = Math.max(most, Math.abs(data[i]));
  if (most < 1e-6) return;
  const gain = peak / most;
  for (let i = 0; i < data.length; i += 1) data[i] *= gain;
}

/**
 * 짜부러지는 소리를 한 판 굽는다.
 *
 * 세 겹이다.
 *   껍질  아주 짧은 잡음 터짐 네댓 개. 이게 '바스락'을 만든다. 하나로는
 *         '툭'이지 바스러지는 소리가 아니다 — 여러 조각이 따로 깨져야 한다.
 *   속    저역만 남긴 잡음. 길고 축축하다. 어두운 몸에서 밝은 내장이 밀려
 *         나오는 그림의 소리쪽 짝이다.
 *   몸통  90Hz 사인 한 번. 손바닥이 면을 치는 소리고, 이게 없으면 때린
 *         무게가 안 실린다.
 */
function bakeCrunch(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * 0.22);
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);

  // 속: 저역 잡음
  const wet = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const t = i / rate;
    wet[i] = (Math.random() * 2 - 1) * Math.exp(-t * 26);
  }
  lowpass(wet, 0.12);

  // 껍질: 짧은 터짐 여러 개
  const dry = new Float32Array(length);
  const cracks = 4 + Math.floor(Math.random() * 3);
  for (let c = 0; c < cracks; c += 1) {
    const at = Math.floor(rate * (0.002 + Math.random() * 0.055));
    const span = Math.floor(rate * (0.003 + Math.random() * 0.006));
    const loud = 0.5 + Math.random() * 0.5;
    for (let i = 0; i < span && at + i < length; i += 1) {
      dry[at + i] += (Math.random() * 2 - 1) * loud * Math.exp((-i / span) * 5);
    }
  }
  highpass(dry, 0.65);

  // 몸통: 낮은 사인
  for (let i = 0; i < length; i += 1) {
    const t = i / rate;
    const thud = Math.sin(t * Math.PI * 2 * 90) * Math.exp(-t * 34) * 0.5;
    data[i] = dry[i] * 0.9 + wet[i] * 0.7 + thud;
  }

  fadeOut(data, Math.floor(rate * 0.02));
  normalize(data, 0.9);
  return buffer;
}

/**
 * 뜯어지는 소리를 한 판 굽는다.
 *
 * 짜부와 다른 점은 '버틴다'는 것이다. 한 번에 터지지 않고, 섬유가 하나씩
 * 끊기며 자잘한 소리가 줄줄이 난다 — 천을 찢을 때 나는 그 소리다. 그래서
 * 잡음을 통째로 깔지 않고, 끊김이 촘촘한 봉투로 긁어낸다. 끝에는 다 끊긴
 * 순간의 젖은 소리를 하나 붙인다.
 */
function bakeRip(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * 0.42);
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);

  // 섬유가 끊기는 자리들. 뒤로 갈수록 촘촘해진다 — 버티다 한꺼번에 준다.
  const snapAt: number[] = [];
  let cursor = rate * 0.01;
  while (cursor < length * 0.78) {
    snapAt.push(Math.floor(cursor));
    cursor += rate * (0.004 + Math.random() * 0.018) * (1 - cursor / length);
  }

  for (const at of snapAt) {
    const span = Math.floor(rate * (0.002 + Math.random() * 0.005));
    const loud = 0.3 + Math.random() * 0.7;
    for (let i = 0; i < span && at + i < length; i += 1) {
      data[at + i] += (Math.random() * 2 - 1) * loud * Math.exp((-i / span) * 4);
    }
  }
  highpass(data, 0.5);

  // 다 끊긴 순간: 젖은 덩어리가 빠지는 소리
  const endAt = Math.floor(length * 0.78);
  for (let i = endAt; i < length; i += 1) {
    const t = (i - endAt) / rate;
    data[i] += (Math.random() * 2 - 1) * Math.exp(-t * 30) * 0.8;
  }
  lowpass(data, 0.55);

  fadeOut(data, Math.floor(rate * 0.04));
  normalize(data, 0.8);
  return buffer;
}

/**
 * 닿는 소리를 한 판 굽는다.
 *
 * 아주 짧다. 떨어진 것이 바닥에 닿은 그 순간만 있으면 되고, 길면 '툭'이
 * 아니라 '퉁'이 된다 — 4cm짜리 몸이 내는 소리는 울리지 않는다.
 */
function bakeTap(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * 0.07);
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);

  for (let i = 0; i < length; i += 1) {
    const t = i / rate;
    const click = (Math.random() * 2 - 1) * Math.exp(-t * 180);
    const body = Math.sin(t * Math.PI * 2 * 170) * Math.exp(-t * 60) * 0.6;
    data[i] = click + body;
  }
  lowpass(data, 0.42);

  fadeOut(data, Math.floor(rate * 0.01));
  normalize(data, 0.55);
  return buffer;
}

/**
 * 기어다니는 소리를 한 판 굽는다. 이어 붙여 끝없이 돌린다.
 *
 * 이건 '발소리 하나'가 아니다. 바퀴가 종이상자 위를 지나갈 때 나는 소리는
 * 또각또각이 아니라 자잘한 긁힘이 쉴 새 없이 이어지는 것이다 — 다리가
 * 여섯이고 초당 대여섯 걸음이라 사람 귀에는 낱개로 안 들린다. 그래서
 * 아주 짧은 긁힘을 촘촘하게 깔아 한 판으로 만들고, 그걸 돌린다.
 *
 * 이음매가 들리면 안 되므로 끝에서 앞으로 겹쳐 접는다. 그냥 이으면 1.2초마다
 * 같은 자리에서 '툭'이 나고, 그 순간 소리가 아니라 파일이 된다.
 */
function bakeSkitter(ctx: BaseAudioContext): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * 1.2);
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);

  // 긁힘 하나는 1~3ms다. 초당 90개쯤 깔면 낱개로 세어지지 않는다.
  const ticks = Math.floor(length / rate * 90);
  for (let t = 0; t < ticks; t += 1) {
    const at = Math.floor(Math.random() * length);
    const span = Math.floor(rate * (0.001 + Math.random() * 0.002));
    const loud = 0.25 + Math.random() * 0.75;
    for (let i = 0; i < span; i += 1) {
      data[(at + i) % length] += (Math.random() * 2 - 1) * loud * Math.exp((-i / span) * 3);
    }
  }
  // 마른 소리다. 저음이 남으면 벌레가 아니라 뭔가 굴러가는 것이 된다.
  highpass(data, 0.72);

  // 이음매 지우기: 끝 40ms를 앞머리에 섞고 그만큼 줄인다.
  const fold = Math.floor(rate * 0.04);
  for (let i = 0; i < fold; i += 1) {
    const k = i / fold;
    data[i] = data[i] * k + data[length - fold + i] * (1 - k);
    data[length - fold + i] *= k;
  }

  normalize(data, 0.5);
  return buffer;
}

/**
 * 소리를 낼 수 있게 차린다.
 *
 * @param camera 듣는 귀를 여기 매단다. XR에서는 머리 포즈가 이 카메라에
 *   들어오므로, 머리를 돌리면 소리도 같이 돈다.
 * @param scene 소리가 나는 자리를 여기에 매단다.
 */
export function makeSounds(camera: THREE.Camera, scene: THREE.Scene, crawlers: number): Sounds {
  const listener = new THREE.AudioListener();
  camera.add(listener);

  const ctx = listener.context;
  const kinds = {
    crunch: Array.from({ length: VARIANTS }, () => bakeCrunch(ctx)),
    rip: Array.from({ length: VARIANTS }, () => bakeRip(ctx)),
    tap: Array.from({ length: VARIANTS }, () => bakeTap(ctx)),
  };

  // 소리 내는 자리들. 미리 만들어 두고 돌려 쓴다 — 소리마다 노드를 새로
  // 만들면 짜부가 여럿 겹칠 때 그 프레임이 튄다.
  const group = new THREE.Group();
  scene.add(group);
  const voices: THREE.PositionalAudio[] = [];
  for (let i = 0; i < VOICES; i += 1) {
    const voice = new THREE.PositionalAudio(listener);
    voice.setRefDistance(NEAR);
    voice.setRolloffFactor(1.6);
    group.add(voice);
    voices.push(voice);
  }
  // ── 기어다니는 소리: 마리마다 하나씩, 끊지 않고 돌린다 ──
  //
  // 한 방 소리와 달리 돌려쓰지 않는다. 여덟 마리가 저마다 다른 자리에서
  // 저마다 다른 빠르기로 기어다니고 있고, 그게 동시에 다 들려야 한다.
  // 틀었다 멈췄다 하지도 않는다 — 시작과 끝에서 '틱' 소리가 나고, 그게
  // 기어다니는 소리보다 크다. 계속 돌리면서 크기만 올렸다 내린다.
  const skitter = bakeSkitter(ctx);
  const crawls: THREE.PositionalAudio[] = [];
  for (let i = 0; i < crawlers; i += 1) {
    const voice = new THREE.PositionalAudio(listener);
    voice.setRefDistance(NEAR);
    voice.setRolloffFactor(1.6);
    voice.setBuffer(skitter);
    voice.setLoop(true);
    voice.setVolume(0);
    // 마리마다 판의 다른 데서 시작한다. 같은 자리에서 시작하면 여덟이
    // 한 몸처럼 들린다.
    voice.offset = Math.random() * skitter.duration;
    voice.setPlaybackRate(0.9 + Math.random() * 0.2);
    group.add(voice);
    crawls.push(voice);
  }

  let next = 0;
  let on = true;
  /** 소리 종류마다 '직전에 언제 몇 개나 겹쳤는지'. 몰리는 걸 재는 데 쓴다. */
  const recent = new Map<string, { at: number; count: number }>();

  /**
   * 한꺼번에 같은 소리가 쏟아지는 걸 막는다.
   *
   * 복도에 모여 있는 놈들을 한 번에 치면 다섯 마리가 같이 죽는다 — 실제로
   * 미리보기에서 한 대에 다섯이 죽었다. 같은 판 다섯 장이 같은 자리에서
   * 동시에 울리면 다섯 배로 커지는 게 아니라 뭉개져서 '퍽' 한 번이 된다.
   * 겹칠수록 작게 내고, 너무 겹치면 아예 거른다.
   *
   * @returns 이번 소리에 곱할 크기. 0이면 내지 않는다.
   */
  function crowding(kind: string): number {
    const now = ctx.currentTime;
    const seen = recent.get(kind);
    const count = seen !== undefined && now - seen.at < CROWD_WINDOW ? seen.count + 1 : 1;
    recent.set(kind, { at: now, count });
    if (count > CROWD_MAX) return 0;
    return 1 / (1 + 0.6 * (count - 1));
  }

  function play(kind: string, buffers: AudioBuffer[], at: THREE.Vector3, gain: number): void {
    if (!on) return;
    // 제스처 전이면 아직 닫혀 있다. 여기서 깨우려 해 봐야 거절당하고,
    // 소리만 사라진다 — 깨우는 건 버튼이 한다.
    if (ctx.state !== 'running') return;

    const room = crowding(kind);
    if (room === 0) return;

    // 비어 있는 자리를 먼저 쓰고, 다 차 있으면 제일 오래된 것을 끊는다.
    let voice = voices.find((v) => !v.isPlaying);
    if (voice === undefined) {
      voice = voices[next];
      next = (next + 1) % voices.length;
      voice.stop();
    }

    voice.position.copy(at);
    // 자리를 바꿨으니 패너에 바로 반영한다. 씬의 자동 갱신을 꺼 둔 탓에,
    // 안 하면 이번 소리가 직전 소리의 자리에서 난다.
    voice.updateMatrixWorld(true);
    voice.setBuffer(buffers[Math.floor(Math.random() * buffers.length)]);
    voice.setVolume(gain * room);
    // 같은 판이라도 높이가 조금씩 달라야 한 마리씩 다른 것이 된다.
    voice.setPlaybackRate(0.88 + Math.random() * 0.24);
    voice.play();
  }

  return {
    crunch(at) {
      play('crunch', kinds.crunch, at, 1);
    },
    rip(at) {
      play('rip', kinds.rip, at, 1);
    },
    tap(at, strength = 1) {
      play('tap', kinds.tap, at, THREE.MathUtils.clamp(strength, 0.15, 1));
    },
    rustle(index, at, speed) {
      const voice = crawls[index];
      if (voice === undefined) return;
      if (!on || ctx.state !== 'running') {
        if (voice.isPlaying) voice.stop();
        return;
      }
      // 돌리기 시작하는 건 소리가 깨어난 뒤여야 한다. 그 전에 play()를
      // 부르면 멈춘 시계에서 돌기 시작해 영영 안 들린다.
      if (!voice.isPlaying) voice.play();

      voice.position.copy(at);
      voice.updateMatrixWorld(true);

      // 멎은 놈은 조용하다. 빠를수록 커지고 빨라진다 — 크기만 올리면
      // 가까이 온 것이지 빨리 가는 것이 아니다.
      const eager = THREE.MathUtils.clamp(speed / RUSTLE_FULL, 0, 1);
      // 한 번에 바꾸면 '틱' 한다. 50ms에 걸쳐 따라가게 둔다.
      voice.gain.gain.setTargetAtTime(eager * RUSTLE_GAIN, ctx.currentTime, 0.05);
      voice.setPlaybackRate(0.8 + eager * 0.7);
    },
    resume() {
      if (ctx.state === 'running') return;
      void ctx.resume();
    },
    setOn(value) {
      on = value;
      if (value) return;
      for (const voice of voices) if (voice.isPlaying) voice.stop();
      for (const voice of crawls) if (voice.isPlaying) voice.stop();
    },
    isOn() {
      return on;
    },
    state() {
      return {
        상태: ctx.state,
        켬: on,
        울리는중: voices.filter((voice) => voice.isPlaying).length,
        기어다님: +crawls
          .reduce((sum, voice) => sum + (voice.isPlaying ? voice.getVolume() : 0), 0)
          .toFixed(2),
      };
    },
  };
}
