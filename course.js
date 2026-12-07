export const TAPE_WIDTH = 3.2;
export const SEGMENTS = [
  [-35, 0, 100, 0], [-35, 70, 100, 70],
  [0, -35, 0, 105], [70, -35, 70, 105],
];
export const JUNCTIONS = [
  { x: 0, y: 0, label: '좌상단' }, { x: 70, y: 0, label: '우상단' },
  { x: 0, y: 70, label: '좌하단' }, { x: 70, y: 70, label: '우하단' },
];
export const START = { x: 43, y: 0, heading: Math.PI };
export const VIDEO_START = { x: 18.5, y: 0.7, heading: Math.PI + 0.13 };
export const BOARD = { minX: -62, minY: -35, maxX: 100, maxY: 121 };
export const VIEW = { minX: -73, minY: -51, maxX: 115, maxY: 135 };

const SECTION_1_START = { x: 30, y: 20, heading: Math.PI / 2 };
const PROJECT_1_START = { x: 205, y: 65, heading: 0 };

const PROJECT_3_START = { x: 236, y: 65, heading: Math.PI };
// 프로젝트 지도 p.18 전체 보드(cm). 구간 3 선과 함께 구간 1 선도 그린다.
const PROJECT_SECTION1_SEGMENTS = [
  [261, 30, 261, 211.5], [261, 145.5, 306, 145.5],
  [306, 145.5, 306, 211.5], [216, 211.5, 306, 211.5],
  [216, 171, 216, 211.5], [216, 171, 261, 171],
];

export const COURSES = {
  section3: {
    id: 'section3', label: '구간 3', segments: SEGMENTS, junctions: JUNCTIONS,
    board: BOARD, view: VIEW, start: START, launch: VIDEO_START, tapeWidth: TAPE_WIDTH,
  },
  section1: {
    id: 'section1', label: '구간 1',
    // 데모 지도는 108 × 78 cm 보드 두 장을 세로로 붙인 배치다.
    segments: [
      [30, 30, 30, 100], [30, 70, 92, 70], [30, 100, 92, 100],
      [92, 70, 92, 130], [30, 130, 92, 130],
    ],
    junctions: [],
    board: { minX: 0, minY: 0, maxX: 108, maxY: 156 },
    view: { minX: -13, minY: -12, maxX: 123, maxY: 172 },
    start: SECTION_1_START, launch: SECTION_1_START, tapeWidth: TAPE_WIDTH,
  },
  project1: {
    id: 'project1', label: '구간 1', title: '프로젝트 구간 1 코스',
    // 프로젝트 지도 p.18의 보드 전체를 기준으로 한 cm 좌표.
    segments: [
      [190, 65, 261, 65], [261, 30, 261, 211.5], [261, 145.5, 306, 145.5],
      [306, 145.5, 306, 211.5], [216, 211.5, 306, 211.5],
      [216, 171, 216, 211.5], [216, 171, 261, 171],
    ],
    junctions: [],
    board: { minX: 180, minY: 0, maxX: 324, maxY: 234 },
    view: { minX: 169, minY: -10, maxX: 335, maxY: 244 },
    start: PROJECT_1_START, launch: PROJECT_1_START, tapeWidth: TAPE_WIDTH,
    project: {
      curtain: { minX: 241, minY: 83, maxX: 281, maxY: 133 },
      curtainStraight: { minX: 261 - TAPE_WIDTH / 2, minY: 65, maxX: 261 + TAPE_WIDTH / 2, maxY: 145.5 },
      section2Entry: { minX: 216, minY: 55, maxX: 243, maxY: 75 },
    },
  },
  project3: {
    id: 'project3', label: '구간 3', title: '프로젝트 구간 3 코스',
    // 프로젝트 지도 p.18: 세로선 x = 38.5·108.5·178.5, 가로선 y = 65·135(가운데 타일 위 경계 78 + 57),
    // 가지 선은 위 y = 30, 아래 y = 170(아래 가장자리에서 64)까지, 끝에 물체 위치 A~H.
    segments: [
      [2.5, 65, 261, 65], [2.5, 135, 216, 135],
      [38.5, 30, 38.5, 170], [108.5, 30, 108.5, 170], [178.5, 30, 178.5, 170],
      ...PROJECT_SECTION1_SEGMENTS,
    ],
    junctions: [],
    board: { minX: 0, minY: 0, maxX: 324, maxY: 234 },
    view: { minX: -10, minY: 8, maxX: 272, maxY: 192 },
    start: PROJECT_3_START, launch: PROJECT_3_START, tapeWidth: TAPE_WIDTH,
    section3: { section2Entry: { minX: 216, minY: 55, maxX: 243, maxY: 75 } },
  },
  projectFull: {
    id: 'projectFull', label: '전체', title: '프로젝트 전체 코스 (구간 1·2·3)',
    // 구간 3 지도에 구간 1 선이 이어진 프로젝트 지도 전체. 구간 1 출발점에서 시작해
    // 구간 2(정지 구역)에서 블루투스 stop, 이어서 start를 받으면 구간 3 알고리즘으로 주행한다.
    segments: [
      [2.5, 65, 261, 65], [2.5, 135, 216, 135],
      [38.5, 30, 38.5, 170], [108.5, 30, 108.5, 170], [178.5, 30, 178.5, 170],
      ...PROJECT_SECTION1_SEGMENTS,
    ],
    junctions: [],
    board: { minX: 0, minY: 0, maxX: 324, maxY: 234 },
    view: { minX: -10, minY: -10, maxX: 335, maxY: 244 },
    start: PROJECT_1_START, launch: PROJECT_1_START, tapeWidth: TAPE_WIDTH,
    full: true,
    project: {
      curtain: { minX: 241, minY: 83, maxX: 281, maxY: 133 },
      curtainStraight: { minX: 261 - TAPE_WIDTH / 2, minY: 65, maxX: 261 + TAPE_WIDTH / 2, maxY: 145.5 },
      section2Entry: { minX: 216, minY: 55, maxX: 243, maxY: 75 },
    },
    section3: { section2Entry: { minX: 216, minY: 55, maxX: 243, maxY: 75 } },
  },
};
