import * as THREE from 'three';
import { XREstimatedLight } from 'three/addons/webxr/XREstimatedLight.js';

// ---------------------------------------------------------------------------
// 방의 빛
//
// AR에서 '합성한 티'가 제일 먼저 나는 데가 여기다. 벌레는 진짜 책상 위에
// 있는데 그 몸에 박힌 하이라이트는 우리가 코드로 꽂아 둔 가상의 해를 가리키고
// 있다. 방의 창문은 왼쪽인데 벌레만 오른쪽에서 빛을 받으면, 보는 사람이
// 이유를 짚지는 못해도 '얹혀 있다'는 것은 안다.
//
// WebXR에 방의 빛을 알려 주는 길이 있다(light-estimation). 구면조화로 사방의
// 환경광을, 그리고 제일 센 광원의 방향과 색을 준다. 거기에 더해 방을 비추는
// 반사 큐브맵까지 준다 — 등껍질에 진짜 그 방이 비친다.
//
// 전에 이 파일이 없을 때 '퀘스트 브라우저에 light estimation이 없다'고
// 주석에 적어 뒀는데, 그건 확인한 적 없는 추측이었다. 확인하는 길은 두
// 줄이다: optionalFeatures에 넣고 enabledFeatures를 본다. 없으면 없는 대로
// 돌아야 하므로, 어느 쪽이든 같은 코드가 돈다.
//
// ── 없을 때도 환경맵은 깐다 ──
//
// 데스크톱 미리보기와 light-estimation이 없는 기기에서는 방 빛을 모른다.
// 그래도 환경맵은 있어야 한다 — 금속·거친 표면의 반사는 조명이 아니라
// 환경맵에서 나오고, 그게 없으면 아무리 조명을 넣어도 플라스틱으로 보인다.
// three가 주는 실내 환경(RoomEnvironment)을 구워 깔아 둔다.
// ---------------------------------------------------------------------------

export interface Lighting {
  /** 손바닥 패널에 적을 한 줄. */
  status(): string;
  /** 방 빛을 받고 있는지. */
  live(): boolean;
}

/**
 * 환경맵의 세기.
 *
 * 1로 두면 방이 통째로 밝아져서 관 속의 어둠이 사라진다. 그 어둠이 구멍을
 * 구멍으로 만드는 것이라, 반사만 얹힐 만큼만 준다.
 */
const ENV_INTENSITY = 0.45;
/**
 * 방 빛이 들어올 때의 환경맵 세기.
 *
 * 진짜 방이 비치는 것이니 구워 둔 것보다 세게 줘도 되는데, 얼마나 센지는
 * 기기에서 봐야 안다 — 추정값은 그 방의 실제 밝기고 우리 재질은 물리적으로
 * 맞춰 둔 게 아니다. 미리보기에서 1.2까지 올려 보니 등껍질의 갈색이 날아가
 * 베이지색 플라스틱이 됐다. 그 아래로 잡아 두고 패널에서 맞출 것이다.
 */
const LIVE_ENV_INTENSITY = 0.7;

/**
 * 구워 쓸 방. 위가 밝고 아래가 어두운 돔 하나다.
 *
 * three가 주는 RoomEnvironment를 먼저 썼는데 못 쓴다. 그건 제품 사진용
 * 세트다 — 사방에 하얀 소프트박스가 떠 있어서, 딱지날개처럼 매끈하고 작고
 * 심하게 휜 면이 그걸 그대로 비춘다. 실제로 등판이 구겨진 은박지가 됐다.
 * 재질 값을 아무리 내려도 안 바뀌었고, 환경맵을 끄니 사라졌다.
 *
 * 방에는 소프트박스가 없다. 천장이 밝고 바닥이 어둡고 그사이가 벽이다.
 * 밝은 점이 없으면 하이라이트가 하얗게 터지지 않고 결만 남는다.
 */
function makeRoomDome(): THREE.Scene {
  const dome = new THREE.Scene();

  const geometry = new THREE.SphereGeometry(8, 24, 16);
  const position = geometry.getAttribute('position');
  const color = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);

  const low = new THREE.Color(0x15161a); // 바닥
  const mid = new THREE.Color(0x4a4a50); // 벽
  // 천장을 더 낮춰 잡았다. 0xb9bcc4로 두니 위에서 본 딱지날개가 천장을
  // 그대로 비춰 하얗게 탔다 — 실제로도 반들거리는 등딱지는 천장을 비추지만,
  // 그게 색을 다 덮으면 갈색 벌레가 아니라 흰 조각이 된다.
  const high = new THREE.Color(0x8a8d94); // 천장
  const tint = new THREE.Color();

  for (let i = 0; i < position.count; i += 1) {
    const up = position.getY(i) / 8; // -1(아래) ~ 1(위)
    if (up < 0) tint.copy(low).lerp(mid, up + 1);
    else tint.copy(mid).lerp(high, up);
    color.setXYZ(i, tint.r, tint.g, tint.b);
  }
  geometry.setAttribute('color', color);

  dome.add(
    new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true }),
    ),
  );
  return dome;
}

export function makeLighting(renderer: THREE.WebGLRenderer, scene: THREE.Scene): Lighting {
  // ── 없을 때 쓰는 것 ──
  //
  // 방을 모르니 가정한다. 위는 희고 아래는 푸른 실내, 비스듬히 드는 해 하나.
  const sky = new THREE.HemisphereLight(0xffffff, 0x404050, 1.6);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(0.5, 1, 0.4);
  scene.add(sky);
  scene.add(sun);

  // 구워 두는 실내 환경맵. 한 번만 만든다 — PMREM은 싸지 않다.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = makeRoomDome();
  const baked = pmrem.fromScene(room, 0.04).texture;
  pmrem.dispose();

  scene.environment = baked;
  scene.environmentIntensity = ENV_INTENSITY;

  // ── 있을 때 쓰는 것 ──
  //
  // 세션이 열리고 추정이 들어오기 시작하면 estimationstart가 온다. 그 전까지는
  // 위의 가정이 그대로 돈다 — 추정은 몇 프레임 늦게 오고, 그동안 캄캄하면
  // 안 된다.
  const xrLight = new XREstimatedLight(renderer);
  let estimating = false;

  xrLight.addEventListener('estimationstart', () => {
    estimating = true;
    scene.add(xrLight);
    // 가정한 빛은 물러난다. 둘을 같이 켜면 방보다 두 배 밝아진다.
    sky.intensity = 0;
    sun.intensity = 0;
    if (xrLight.environment !== null) {
      scene.environment = xrLight.environment;
      scene.environmentIntensity = LIVE_ENV_INTENSITY;
    }
  });

  xrLight.addEventListener('estimationend', () => {
    estimating = false;
    scene.remove(xrLight);
    sky.intensity = 1.6;
    sun.intensity = 2;
    scene.environment = baked;
    scene.environmentIntensity = ENV_INTENSITY;
  });

  return {
    status() {
      if (estimating) {
        return xrLight.environment === null ? '방 빛(반사 없음)' : '방 빛 + 반사';
      }
      return '가정한 빛';
    },
    live() {
      return estimating;
    },
  };
}
