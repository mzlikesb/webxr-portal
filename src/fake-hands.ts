import * as THREE from 'three';
import type { TrackedHand } from './hands';

// ---------------------------------------------------------------------------
// [미리보기 전용] 가짜 손
//
// 손 추적은 XR 세션에만 온다. 그래서 손바닥 디버그 패널은 데스크톱에서 한 줄도
// 돌지 않고, 헤드셋을 쓰지 않으면 맞는지 틀렸는지 알 수가 없다 — 가짜 방
// 평면(fake-room.ts)을 만든 것과 똑같은 이유다.
//
// 왼손을 눈앞에 띄워 손바닥이 카메라를 보게 세운다. 패널이 뜰 조건이 이것뿐이라
// 이걸로 자리·방향·글자까지 다 확인된다. 오른손 검지 끝은 창구로 아무 데나
// 옮길 수 있어서, 버튼을 누르는 길도 여기서 밟힌다.
// ---------------------------------------------------------------------------

/** 왼손을 눈에서 이만큼 앞에 둔다(m). 손바닥을 들여다보는 거리쯤. */
const REACH = 0.35;
/** 그리고 이만큼 아래, 이만큼 왼쪽에. */
const DROP = 0.12;
const LEFT = 0.1;

/** 손을 치워 두는 자리. 여기 있으면 아무것도 건드리지 않는다. */
const AWAY = new THREE.Vector3(0, -99, 0);

function makeFake(handedness: 'left' | 'right'): TrackedHand {
  return {
    handedness,
    tracked: true,
    tips: Array.from({ length: 5 }, () => new THREE.Vector3().copy(AWAY)),
    palm: new THREE.Vector3().copy(AWAY),
    palmNormal: new THREE.Vector3(0, 0, 1),
    palmUp: new THREE.Vector3(0, 1, 0),
    palmVelocity: new THREE.Vector3(),
    peakSpeed: 0,
  };
}

export const fakeHands: TrackedHand[] = [makeFake('left'), makeFake('right')];

const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const up = new THREE.Vector3();

/**
 * 왼손을 눈앞에 세운다. 매 프레임 부른다.
 *
 * @param viewerPosition 머리 위치(월드)
 * @param viewerQuaternion 머리 자세(월드)
 */
export function updateFakeHands(
  viewerPosition: THREE.Vector3,
  viewerQuaternion: THREE.Quaternion,
): void {
  forward.set(0, 0, -1).applyQuaternion(viewerQuaternion);
  right.set(1, 0, 0).applyQuaternion(viewerQuaternion);
  up.set(0, 1, 0).applyQuaternion(viewerQuaternion);

  const left = fakeHands[0];
  // 창구가 왼손을 쓰고 있으면 건드리지 않는다. 두 손으로 같이 쥐는 걸
  // 시험하려면 왼손도 집는 자세여야 하는데, 여기서 매 프레임 눈앞으로
  // 끌어다 놓으면 쥔 것이 눈앞을 보게 돌아가 버린다.
  if (driven.has('left')) return;
  left.palm
    .copy(viewerPosition)
    .addScaledVector(forward, REACH)
    .addScaledVector(up, -DROP)
    .addScaledVector(right, -LEFT);
  // 손바닥은 눈을 본다. 패널이 뜨는 조건이 정확히 이것이다.
  left.palmNormal.copy(forward).negate();
  left.palmUp.copy(up);
}

/**
 * 손 하나를 통째로 아무 자리·자세·속도로 둔다.
 *
 * 때리기 판정은 손바닥이 면을 마주 보는지, 얼마나 빨랐는지로 가른다. 그건
 * 머리로 맞출 수 있는 값이 아니라 실제로 돌려 봐야 하는 값이다.
 *
 * 손바닥과 손가락 끝을 따로 받는다. 내려칠 때는 손바닥이 벌레 위로 오고,
 * 찌를 때는 손가락만 닿고 손바닥은 한 뼘 뒤에 남는다 — 그 차이를 그대로
 * 만들 수 있어야 판정을 시험할 수 있다.
 */
export function setFakeHand(
  handedness: 'left' | 'right',
  palmPoint: THREE.Vector3,
  tipPoint: THREE.Vector3,
  palmNormal: THREE.Vector3,
  velocity: THREE.Vector3,
  peakSpeed: number,
): void {
  const hand = fakeHands.find((h) => h.handedness === handedness);
  if (hand === undefined) return;

  hand.tracked = true;
  hand.palm.copy(palmPoint);
  for (const tip of hand.tips) tip.copy(tipPoint);
  // 엄지만 떼어 놓는다. 다섯을 한 점에 모아 두면 엄지-검지 간격이 0이라
  // 늘 '집은 손'으로 읽히고, 때리기는 집기 뒤에 도는 탓에 벌레가 짜부러지는
  // 대신 붙들린다. 때리는 손은 펴져 있다.
  hand.tips[0].addScaledVector(PINCH_AXIS, 0.08);
  hand.palmNormal.copy(palmNormal).normalize();
  hand.palmVelocity.copy(velocity);
  hand.peakSpeed = peakSpeed;
}

/**
 * 오른손 검지 끝을 아무 데나 둔다. 버튼을 누르는 길을 밟아 보려고 둔 창구다.
 *
 * 미리보기에는 진짜 손가락이 없으니 눌렀다 떼는 것도 여기서 한다 — 눌러 두고
 * 다음 프레임에 멀리 치우면 한 번 누른 것이 된다.
 */
export function setFakeFingertip(x: number, y: number, z: number): void {
  fakeHands[1].tips[1].set(x, y, z);
}

/**
 * 오른손의 엄지와 검지 끝을 집는 자세로 둔다.
 *
 * 집기 판정은 이 두 점의 '간격'으로 갈리는데, setFakeHand는 손가락 다섯을
 * 한 점에 모아 둔다 — 그걸로는 영영 집고 있는 손이 된다. 간격을 직접 주는
 * 창구가 따로 있어야 '벌린 손'을 흉내 낼 수 있다.
 *
 * 손바닥 자세도 같이 준다. 쥔 것이 손을 따라 도는지는 손을 돌려 봐야 아는데,
 * 가짜 손은 늘 같은 자세라 데스크톱에서는 한 번도 돌지 않았다.
 *
 * @param gap 엄지-검지 간격(m). 좁으면 집은 것, 넓으면 편 것.
 * @param yaw 월드 위를 축으로 손을 돌린 각(라디안)
 * @param roll 손가락이 가리키는 축으로 손목을 비튼 각(라디안)
 */
export function setFakePinch(
  point: THREE.Vector3,
  gap: number,
  velocity?: THREE.Vector3,
  yaw = 0,
  roll = 0,
  which: 'left' | 'right' = 'right',
): void {
  const hand = which === 'left' ? fakeHands[0] : fakeHands[1];
  driven.add(which);
  hand.tracked = true;
  hand.tips[0].copy(point).addScaledVector(PINCH_AXIS, gap / 2);
  hand.tips[1].copy(point).addScaledVector(PINCH_AXIS, -gap / 2);
  // 나머지 손가락은 치워 둔다. 두면 건드리기 판정에 걸려서, 집으려고
  // 다가가는 것만으로 바퀴가 달아난다.
  for (let i = 2; i < hand.tips.length; i += 1) hand.tips[i].copy(AWAY);
  // 손바닥은 손가락 뒤에 둔다. 때리기는 손바닥으로만 판정하므로, 집는 동안
  // 때린 것이 되지 않게 멀찍이 두고 속도도 0으로 둔다.
  hand.palm.copy(point).addScaledVector(PINCH_AXIS, 0.08);
  // 던지는 속도는 손바닥 속도에서 읽는다. 안 주면 가만히 있는 손이다.
  if (velocity === undefined) hand.palmVelocity.set(0, 0, 0);
  else hand.palmVelocity.copy(velocity);
  // 때리기는 최고 속력으로 가른다. 집는 손이 때린 것이 되면 안 된다.
  hand.peakSpeed = 0;

  // 바닥의 것을 집는 자세에서 시작한다 — 손바닥은 아래, 손가락은 -Z.
  pinchSpin.setFromAxisAngle(ROLL_AXIS, roll);
  pinchSpin.premultiply(pinchYaw.setFromAxisAngle(YAW_AXIS, yaw));
  hand.palmNormal.set(0, -1, 0).applyQuaternion(pinchSpin);
  hand.palmUp.set(0, 0, -1).applyQuaternion(pinchSpin);
}

/** 창구가 직접 몰고 있는 손. 매 프레임 세우는 일에서 빼 둔다. */
const driven = new Set<'left' | 'right'>();

/** 집는 두 손가락이 벌어지는 축. 아무 방향이어도 되고, 간격만 뜻이 있다. */
const PINCH_AXIS = new THREE.Vector3(1, 0, 0);
const YAW_AXIS = new THREE.Vector3(0, 1, 0);
/** 손가락이 가리키는 쪽. 손목을 비트는 축이다. */
const ROLL_AXIS = new THREE.Vector3(0, 0, -1);
const pinchSpin = new THREE.Quaternion();
const pinchYaw = new THREE.Quaternion();

/** 오른손을 치운다. 때려 본 뒤 계속 거기 있으면 매 프레임 때리게 된다. */
export function clearFakeHand(): void {
  setFakeHand('right', AWAY, AWAY, UP_AXIS, ZERO, 0);
}

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Vector3();
