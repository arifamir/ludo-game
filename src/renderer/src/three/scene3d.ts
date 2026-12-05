import {
  ALL_COLORS,
  FINISH_PROGRESS,
  HOME_CELLS,
  HOME_START,
  START_INDEX,
  TRACK_CELLS,
  YARD_ORIGIN,
  YARD_SLOT_OFFSETS,
  YARD_PROGRESS,
  gridCellFor,
  isSafeIndex,
  must,
  trackIndexOf
} from '@engine/board'
import type { DiceValue, GameState, Move, PlayerColor, Token } from '@engine/types'
import { gsap } from 'gsap'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

/**
 * Three.js renderer — "Lacquer & Brass" premium tabletop look.
 *
 * World mapping: one grid cell = one world unit.
 * world.x = col - 7, world.z = row - 7, +y is up, board surface at y = 0.
 *
 * All animations are GSAP timelines with timer fallbacks so the game can
 * never get stuck when rAF is throttled (occluded window).
 */

const TILE_Y = 0.16
/** Keycap tiles: dark skirt + beveled cap that pops off the board. */
const TILE_CAP_BASE_Y = 0.05
const TILE_CAP_H = TILE_Y - TILE_CAP_BASE_Y
const HOP_HEIGHT = 0.5
const HOP_DURATION = 0.18

// Lacquer & Brass palette (exact values from Main.dc.html design).
// The near-black frame, table and centre medallion use MeshLambertMaterial
// (diffuse only): with a fixed top-down camera and fixed lights, a PBR
// material's specular term adds a uniform grey sheen that washes out these
// dark navies, and darkening the base colour can't get under it.
const PALETTE = {
  background: 0x12141b,
  frame: 0x1e2230,
  brass: 0xc9a45c,
  brassDark: 0x8c6e37,
  ivory: 0xfbf8f1,
  surface: 0xd9d0be,
  starCell: 0xf4ecdc,
  slotFill: 0xefe8da,
  table: 0x12141b
} as const

const THEME: Readonly<
  Record<PlayerColor, { main: number; dark: number; light: number; hex: string }>
> = {
  // dark/light match the sidebar token gradients in main.ts (TOKEN_DARK/TOKEN_LIGHT).
  red: { main: 0xc7343e, dark: 0x861c25, light: 0xee8a90, hex: '#C7343E' },
  green: { main: 0x2f8f5b, dark: 0x1a5a37, light: 0x7fd1a3, hex: '#2F8F5B' },
  yellow: { main: 0xe5aa22, dark: 0x9c6d0c, light: 0xfbde8c, hex: '#E5AA22' },
  blue: { main: 0x2e5bb5, dark: 0x193977, light: 0x86a9ee, hex: '#2E5BB5' }
}

/** Dice face → Euler rotation that brings that face to point up (+y). */
// prettier-ignore
const DICE_EULER: Readonly<Record<DiceValue, readonly [number, number, number]>> = {
  1: [-Math.PI / 2, 0, 0],
  2: [0, 0, 0],
  3: [0, 0, Math.PI / 2],
  4: [0, 0, -Math.PI / 2],
  5: [Math.PI, 0, 0],
  6: [Math.PI / 2, 0, 0]
}

/** BoxGeometry material order: +x, -x, +y, -y, +z, -z. */
const DICE_FACE_ORDER: readonly DiceValue[] = [3, 4, 2, 5, 1, 6]

// prettier-ignore
const DICE_PIPS: Readonly<Record<DiceValue, readonly (readonly [number, number])[]>> = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
  4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
  5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
  6: [[0.27, 0.25], [0.73, 0.25], [0.27, 0.5], [0.73, 0.5], [0.27, 0.75], [0.73, 0.75]]
}

// ---- 3D dice throw ----
/** Edge length of the die (a cell is ~0.94): hero-sized, like the reference art. */
const DIE_SIZE = 1.45
const DIE_RADIUS = 0.26
/**
 * Presentation tilt about +x. The camera looks straight down, so the die is
 * drawn as if seen from the front-above: result face plus two sides.
 */
const DIE_TILT = -0.55
/** Keeps the tilted die clear of the tiles. */
const DIE_LIFT = 0.95
const DIE_DROP_H = 4.2
/** Effective rolling radius: how far the die travels per radian of roll. */
const DIE_ROLL_R = 0.75
/** Throw phases (s): fall, bounce 1, bounce 2, roll, settle wobble. */
const DIE_T = { fall: 0.42, b1: 0.3, b2: 0.18, roll: 0.24, wobble: 0.22 } as const
const DIE_T_REST = DIE_T.fall + DIE_T.b1 + DIE_T.b2 + DIE_T.roll + DIE_T.wobble
const DIE_BOUNCE_H = [1.05, 0.36] as const

interface Vec3 {
  x: number
  y: number
  z: number
}

interface ConfettiState {
  points: THREE.Points
  velocities: Float32Array
  phases: Float32Array
  start: number
}

export interface DiceAnimOptions {
  onBounce?: (softness: number) => void
  onLand?: () => void
}

export function slotIndexOf(tokenId: string): number {
  const parts = tokenId.split('-')
  const slot = Number.parseInt(parts[1] ?? '0', 10)
  return Number.isFinite(slot) ? slot % 4 : 0
}

export class ThreeScene {
  /** Fired when the user clicks a highlighted (movable) token. */
  onTokenClick: ((tokenId: string) => void) | null = null

  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private world = new THREE.Group()
  private camera: THREE.OrthographicCamera
  private controls: OrbitControls
  private raycaster = new THREE.Raycaster()
  private pointer = new THREE.Vector2()
  private pressAt: { x: number; y: number } | null = null
  private canvas: HTMLCanvasElement

  private tokenMeshes = new Map<string, THREE.Group>()
  private tokenShadowMeshes = new Map<string, THREE.Mesh>()
  private diceMeshes: THREE.Mesh[] = []
  private rings: THREE.Mesh[] = []
  private ghosts: THREE.Mesh[] = []
  private hoverDots: THREE.Mesh[] = []
  private starMeshes: THREE.Mesh[] = []
  private yardMeshes = new Map<PlayerColor, THREE.Mesh>()
  private yardPads = new Map<PlayerColor, THREE.Mesh>()
  private labelSprites = new Map<PlayerColor, THREE.Sprite>()
  private confettiState: ConfettiState | null = null
  /** Warm-up die materials, kept alive so their compiled shaders stay cached. */
  private diceMaterials: THREE.Material[] | null = null
  /** Studio reflections for the die only (lazy; shared by every roll). */
  private diceEnvMap: THREE.Texture | null = null
  private shadowTexture: THREE.Texture | null = null
  private lastRenderNow = 0
  private shakeAmp = 0
  /** Shared keycap geometry: darker skirt + rounded beveled cap (design look). */
  private tileSkirtGeo = roundedExtrude(0.94, 0.94, TILE_CAP_BASE_Y + 0.02, 0.14, 0.015)
  private tileCapGeo = roundedExtrude(0.88, 0.88, TILE_CAP_H, 0.13, 0.024)
  private highlightColor = 0xffffff
  private highlightState: GameState | null = null
  private highlightMoves: readonly Move[] = []
  private hoveredTokenId: string | null = null
  private reduceMotion = false

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap

    this.scene = new THREE.Scene()
    this.scene.background = new THREE.Color(PALETTE.background)
    this.scene.add(this.world)

    // Flat plan view: orthographic camera looking straight down (like the
    // reference board art). The world group rotates so the current player's
    // yard sits at the bottom-left.
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 120)
    this.camera.position.set(0, 24, 0)
    this.camera.up.set(0, 0, -1)
    this.camera.lookAt(0, 0, 0)

    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.target.set(0, 0, 0)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.08
    this.controls.enablePan = false
    this.controls.enableRotate = false // plan view: no orbiting
    this.controls.enableZoom = true
    this.controls.minZoom = 0.6
    this.controls.maxZoom = 2.4

    this.buildLights()
    this.buildBoard()
    this.warmUpDice()

    canvas.addEventListener('pointerdown', (e) => {
      this.pressAt = { x: e.clientX, y: e.clientY }
    })
    canvas.addEventListener('click', (e) => this.handleClick(e))
    canvas.addEventListener('pointermove', (e) => this.handleHover(e))
    canvas.addEventListener('pointerleave', () => this.clearHoverDots())
  }

  setReduceMotion(enabled: boolean): void {
    this.reduceMotion = enabled
  }

  // ---------- Setup ----------

  resize(): void {
    const w = this.canvas.clientWidth || 1
    const h = this.canvas.clientHeight || 1
    this.renderer.setSize(w, h, false)
    // Contain-fit: the 16.4-unit board always fits the smaller dimension.
    const halfBase = 8.9
    const aspect = w / h
    if (aspect >= 1) {
      this.camera.left = -halfBase * aspect
      this.camera.right = halfBase * aspect
      this.camera.top = halfBase
      this.camera.bottom = -halfBase
    } else {
      this.camera.left = -halfBase
      this.camera.right = halfBase
      this.camera.top = halfBase / aspect
      this.camera.bottom = -halfBase / aspect
    }
    this.camera.updateProjectionMatrix()
  }

  /**
   * (Board rotation was removed by request — the plan view stays still.)
   */

  private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0xfffaf3, 0x23263a, 1.0)
    this.scene.add(hemi)

    const sun = new THREE.DirectionalLight(0xfffaf3, 2.15)
    sun.position.set(9, 16, 7)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.camera.left = -11
    sun.shadow.camera.right = 11
    sun.shadow.camera.top = 11
    sun.shadow.camera.bottom = -11
    sun.shadow.camera.near = 2
    sun.shadow.camera.far = 45
    sun.shadow.bias = -0.0004
    sun.shadow.radius = 6
    this.scene.add(sun)

    // Near-neutral warm fill from the opposite side. Was 0xc9a45c @ 0.25;
    // a strongly brass-tinted fill made ivory read beige, so it's desaturated
    // and slightly stronger instead (same brightness budget, less colour cast).
    const fill = new THREE.DirectionalLight(0xe8dfc9, 0.4)
    fill.position.set(-8, 10, -6)
    this.scene.add(fill)
  }

  private buildBoard(): void {
    // Table surface.
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(34, 48),
      new THREE.MeshLambertMaterial({ color: PALETTE.table })
    )
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.62
    ground.receiveShadow = true
    this.scene.add(ground)

    // Dark navy frame with a thin brass inner border (rounded corners).
    const frame = new THREE.Mesh(
      roundedExtrude(16.4, 16.4, 0.5, 0.6, 0.05),
      new THREE.MeshLambertMaterial({ color: PALETTE.frame })
    )
    frame.position.y = -0.61
    frame.receiveShadow = true
    this.world.add(frame)

    // Thin brass pinstripe just above the frame (design: a ~0.03-unit line at
    // 15.8–15.87 units with a dark gap before the 15.0-unit board base).
    const borderShape = roundedRectShape(15.87, 15.87, 0.5)
    borderShape.holes.push(new THREE.Path(roundedRectShape(15.8, 15.8, 0.46).getPoints(48)))
    const brassBorder = new THREE.Mesh(
      new THREE.ShapeGeometry(borderShape),
      new THREE.MeshStandardMaterial({ color: PALETTE.brass, roughness: 0.35, metalness: 0.15 })
    )
    brassBorder.rotation.x = -Math.PI / 2
    brassBorder.position.y = -0.1
    this.world.add(brassBorder)

    const base = new THREE.Mesh(
      roundedExtrude(15.0, 15.0, 0.5, 0.32, 0.03),
      new THREE.MeshStandardMaterial({ color: PALETTE.surface, roughness: 0.85 })
    )
    base.position.y = -0.5
    base.receiveShadow = true
    this.world.add(base)

    this.buildYards()
    this.buildTrack()
    this.buildHomes()
    this.buildCenter()
    this.buildLabels()
  }

  private tile(color: number, x: number, z: number): THREE.Mesh {
    // Keycap tile: darker skirt underneath + rounded beveled cap on top,
    // so every square visibly pops off the board surface.
    const skirt = new THREE.Mesh(
      this.tileSkirtGeo,
      new THREE.MeshStandardMaterial({ color: darken(color, 0.66), roughness: 0.75 })
    )
    skirt.position.set(x, 0, z)
    skirt.receiveShadow = true
    this.world.add(skirt)

    const cap = new THREE.Mesh(
      this.tileCapGeo,
      new THREE.MeshStandardMaterial({ color, roughness: 0.55 })
    )
    cap.position.set(x, TILE_CAP_BASE_Y, z)
    cap.receiveShadow = true
    this.world.add(cap)
    return cap
  }

  /** Flat arrow lying on a tile, pointing along (dx, dz). */
  private addArrow(x: number, z: number, colorHex: number, dx: number, dz: number): void {
    const arrow = new THREE.Mesh(
      new THREE.ShapeGeometry(arrowShape()),
      new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.5 })
    )
    // The shape points +y; Euler XYZ applies Rz first, then Rx(-90°) lays it
    // flat (+y → -z), so the yaw that yields world direction (dx, dz) is
    // atan2(-dx, -dz). (The old cone formula gave (dx, -dz) — green/blue
    // arrows pointed off the board.)
    arrow.rotation.x = -Math.PI / 2
    arrow.rotation.z = Math.atan2(-dx, -dz)
    arrow.position.set(x, TILE_Y + 0.012, z)
    this.world.add(arrow)
  }

  private buildYards(): void {
    for (const color of ALL_COLORS) {
      const origin = YARD_ORIGIN[color]
      // Strict 15x15 grid: a yard spans cells origin..origin+5 (6x6), flush
      // to the corner. Block positions use world = gridX - 7.5.
      const cx = origin.col + 3 - 7.5
      const cz = origin.row + 3 - 7.5
      const theme = THEME[color]

      const yard = new THREE.Mesh(
        roundedExtrude(6.0, 6.0, 0.14, 0.23, 0.03),
        new THREE.MeshStandardMaterial({ color: theme.main, roughness: 0.5 })
      )
      yard.position.set(cx, 0, cz)
      yard.receiveShadow = true
      this.world.add(yard)
      this.yardMeshes.set(color, yard)

      const pad = new THREE.Mesh(
        roundedExtrude(4.6, 4.6, 0.18, 0.2, 0.03),
        new THREE.MeshStandardMaterial({ color: PALETTE.ivory, roughness: 0.85 })
      )
      pad.position.set(cx, 0, cz)
      pad.receiveShadow = true
      this.world.add(pad)
      this.yardPads.set(color, pad)

      for (const [slotRow, slotCol] of YARD_SLOT_OFFSETS) {
        const dr = designYardOffset(slotRow)
        const dc = designYardOffset(slotCol)
        const x = origin.col + dc - 7.5
        const z = origin.row + dr - 7.5
        // Design: filled cream slot with a colored border ring.
        const fill = new THREE.Mesh(
          new THREE.CylinderGeometry(0.55, 0.55, 0.05, 28),
          new THREE.MeshStandardMaterial({ color: PALETTE.slotFill, roughness: 0.8 })
        )
        fill.position.set(x, 0.2, z)
        this.world.add(fill)
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.55, 0.035, 10, 32),
          new THREE.MeshStandardMaterial({ color: theme.main, roughness: 0.45 })
        )
        ring.rotation.x = Math.PI / 2
        ring.position.set(x, 0.22, z)
        this.world.add(ring)
      }
    }
  }

  private buildTrack(): void {
    const startColorAt = new Map<number, PlayerColor>()
    for (const color of ALL_COLORS) startColorAt.set(START_INDEX[color], color)

    for (let i = 0; i < TRACK_CELLS.length; i++) {
      const [row, col] = must(TRACK_CELLS[i], 'track cell')
      const startColor = startColorAt.get(i)
      const starCell = !startColor && isStarIndex(i)
      this.tile(
        startColor ? THEME[startColor].main : starCell ? PALETTE.starCell : PALETTE.ivory,
        col - 7,
        row - 7
      )

      if (startColor) {
        // White arrow on the colored start square, pointing along travel.
        const dirs: Record<PlayerColor, { x: number; z: number }> = {
          red: { x: 1, z: 0 },
          green: { x: 0, z: 1 },
          yellow: { x: -1, z: 0 },
          blue: { x: 0, z: -1 }
        }
        const d = dirs[startColor]
        this.addArrow(col - 7, row - 7, 0xffffff, d.x, d.z)
      } else if (starCell) {
        // Design: brass star with a dark outline on a tinted cell.
        const outline = new THREE.Mesh(
          new THREE.ExtrudeGeometry(starShape(0.21, 0.095), { depth: 0.03, bevelEnabled: false }),
          new THREE.MeshStandardMaterial({ color: PALETTE.brassDark, roughness: 0.6 })
        )
        outline.rotation.x = -Math.PI / 2
        outline.scale.setScalar(1.1)
        outline.position.set(col - 7, TILE_Y + 0.004, row - 7)
        this.world.add(outline)

        const star = new THREE.Mesh(
          new THREE.ExtrudeGeometry(starShape(0.21, 0.095), { depth: 0.03, bevelEnabled: false }),
          new THREE.MeshStandardMaterial({
            color: PALETTE.brass,
            roughness: 0.35,
            metalness: 0.15,
            emissive: 0x000000
          })
        )
        star.rotation.x = -Math.PI / 2
        star.position.set(col - 7, TILE_Y + 0.012, row - 7)
        this.world.add(star)
        this.starMeshes.push(star)
      }
    }

    // Design detail: colored arrows on the white cells that feed each home
    // column — (0,7) green, (7,0) red, (7,14) yellow, (14,7) blue.
    this.addArrow(0, -7, THEME.green.main, 0, 1)
    this.addArrow(-7, 0, THEME.red.main, 1, 0)
    this.addArrow(7, 0, THEME.yellow.main, -1, 0)
    this.addArrow(0, 7, THEME.blue.main, 0, -1)
  }

  private buildHomes(): void {
    for (const color of ALL_COLORS) {
      for (const [row, col] of HOME_CELLS[color]) {
        this.tile(THEME[color].main, col - 7, row - 7)
      }
    }
  }

  private buildCenter(): void {
    // prettier-ignore
    const triangles: Array<{ color: PlayerColor; verts: Array<[number, number]> }> = [
      { color: 'green', verts: [[-1.5, -1.5], [1.5, -1.5], [0, 0]] },
      { color: 'yellow', verts: [[1.5, -1.5], [1.5, 1.5], [0, 0]] },
      { color: 'blue', verts: [[1.5, 1.5], [-1.5, 1.5], [0, 0]] },
      { color: 'red', verts: [[-1.5, 1.5], [-1.5, -1.5], [0, 0]] }
    ]
    for (const t of triangles) {
      const geo = new THREE.BufferGeometry()
      const positions = new Float32Array(t.verts.flatMap(([x, z]) => [x, TILE_Y + 0.01, z]))
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
      geo.setIndex([0, 1, 2])
      geo.computeVertexNormals()
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          color: THEME[t.color].main,
          roughness: 0.55,
          side: THREE.DoubleSide
        })
      )
      this.world.add(mesh)
    }

    // Brass star medallion at the very center (like the reference art):
    // dark circle with a brass ring, brass star, subtle diagonals.
    const diagonalMaterial = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.12
    })
    for (const angle of [Math.PI / 4, -Math.PI / 4]) {
      const line = new THREE.Mesh(new THREE.BoxGeometry(4.24, 0.012, 0.035), diagonalMaterial)
      line.rotation.y = angle
      line.position.y = TILE_Y + 0.02
      this.world.add(line)
    }

    const medallion = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.5, 0.06, 32),
      new THREE.MeshLambertMaterial({ color: PALETTE.frame })
    )
    medallion.position.y = TILE_Y + 0.05
    this.world.add(medallion)

    const brassRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.49, 0.035, 12, 40),
      new THREE.MeshStandardMaterial({ color: PALETTE.brass, roughness: 0.3, metalness: 0.15 })
    )
    brassRing.rotation.x = Math.PI / 2
    brassRing.position.y = TILE_Y + 0.06
    this.world.add(brassRing)

    const centerStar = new THREE.Mesh(
      new THREE.ExtrudeGeometry(starShape(0.25, 0.11), { depth: 0.04, bevelEnabled: false }),
      new THREE.MeshStandardMaterial({ color: PALETTE.brass, roughness: 0.3, metalness: 0.15 })
    )
    centerStar.rotation.x = -Math.PI / 2
    centerStar.position.y = TILE_Y + 0.09
    this.world.add(centerStar)
  }

  private buildLabels(): void {
    for (const color of ALL_COLORS) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: makeLabelTexture(color),
          transparent: true,
          depthWrite: false
        })
      )
      sprite.scale.set(3.2, 0.8, 1)
      const origin = YARD_ORIGIN[color]
      sprite.position.set(origin.col + 3 - 7.5, 1.35, origin.row + 3 - 7.5)
      this.world.add(sprite)
      this.labelSprites.set(color, sprite)
    }
  }

  /** Update the floating name label above a yard. */
  setPlayerName(color: PlayerColor, name: string): void {
    const sprite = this.labelSprites.get(color)
    if (!sprite) return
    const material = sprite.material as THREE.SpriteMaterial
    material.map?.dispose()
    material.map = makeLabelTexture(color, name)
    material.needsUpdate = true
  }

  /** Dim yards (and hide their labels) for players not in this game. */
  setIncludedPlayers(included: ReadonlySet<PlayerColor>): void {
    for (const color of ALL_COLORS) {
      const on = included.has(color)
      const yard = this.yardMeshes.get(color)
      const pad = this.yardPads.get(color)
      const label = this.labelSprites.get(color)
      if (yard) {
        const mat = yard.material as THREE.MeshStandardMaterial
        mat.color.setHex(on ? THEME[color].main : 0x2a2d3a)
      }
      if (pad) pad.visible = on
      if (label) label.visible = on
    }
  }

  // ---------- Tokens ----------

  reset(): void {
    for (const mesh of this.tokenMeshes.values()) this.world.remove(mesh)
    for (const shadow of this.tokenShadowMeshes.values()) this.world.remove(shadow)
    this.tokenMeshes.clear()
    this.tokenShadowMeshes.clear()
    for (const dice of this.diceMeshes) this.world.remove(dice)
    this.diceMeshes = []
    this.clearHighlights()
    this.clearHoverDots()
    this.clearConfetti()
  }

  syncTokens(state: GameState): void {
    const groups = new Map<string, Token[]>()
    for (const token of state.tokens) {
      let mesh = this.tokenMeshes.get(token.id)
      if (!mesh) {
        mesh = this.makeTokenMesh(token.owner)
        mesh.userData.tokenId = token.id
        this.tokenMeshes.set(token.id, mesh)
        this.world.add(mesh)
        const shadow = this.makeTokenShadow()
        this.tokenShadowMeshes.set(token.id, shadow)
        this.world.add(shadow)
      }
      const p = this.groundPosition(token)
      const key = `${p.x.toFixed(2)},${p.z.toFixed(2)}`
      const list = groups.get(key) ?? []
      list.push(token)
      groups.set(key, list)
    }

    for (const list of groups.values()) {
      if (list.length === 1) {
        const token = list[0]
        if (!token) continue
        const mesh = this.tokenMeshes.get(token.id)
        const p = this.groundPosition(token)
        if (mesh) mesh.position.set(p.x, p.y, p.z)
        this.moveShadowTo(token.id, p.x, p.z, 0)
        continue
      }
      const spread = 0.22
      list.forEach((token, i) => {
        const mesh = this.tokenMeshes.get(token.id)
        if (!mesh) return
        const p = this.groundPosition(token)
        const angle = (i / list.length) * Math.PI * 2
        const x = p.x + Math.cos(angle) * spread
        const z = p.z + Math.sin(angle) * spread
        mesh.position.set(x, p.y, z)
        this.moveShadowTo(token.id, x, z, 0)
      })
    }
  }

  private makeTokenMesh(color: PlayerColor): THREE.Group {
    const group = new THREE.Group()
    const theme = THEME[color]
    // Cute glossy ball (design: radial-gradient circle with an inner dot).
    const material = new THREE.MeshPhysicalMaterial({
      color: theme.main,
      roughness: 0.25,
      metalness: 0.05,
      clearcoat: 0.9,
      clearcoatRoughness: 0.25
    })

    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.4, 0.09, 28),
      new THREE.MeshStandardMaterial({ color: theme.dark, roughness: 0.5 })
    )
    base.position.y = 0.045
    base.castShadow = true
    group.add(base)

    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.37, 28, 20), material)
    dome.position.y = 0.27
    dome.scale.set(1, 0.82, 1)
    dome.castShadow = true
    group.add(dome)

    // Inner dot on top (design: small centered gradient circle).
    const dot = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 16, 12),
      new THREE.MeshPhysicalMaterial({
        color: theme.light,
        roughness: 0.3,
        clearcoat: 0.8,
        clearcoatRoughness: 0.3
      })
    )
    dot.position.y = 0.52
    dot.scale.set(1, 0.55, 1)
    group.add(dot)

    return group
  }

  private makeTokenShadow(): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: this.getShadowTexture(),
        transparent: true,
        opacity: 0.35,
        depthWrite: false
      })
    )
    mesh.rotation.x = -Math.PI / 2
    mesh.scale.setScalar(0.9)
    return mesh
  }

  private moveShadowTo(tokenId: string, x: number, z: number, lift: number): void {
    const shadow = this.tokenShadowMeshes.get(tokenId)
    if (!shadow) return
    const shrink = Math.max(0.45, 1 - lift * 0.5)
    shadow.position.set(x, TILE_Y + 0.012, z)
    shadow.scale.setScalar(0.9 * shrink)
    ;(shadow.material as THREE.MeshBasicMaterial).opacity = 0.35 * shrink
  }

  /** Soft round radial-gradient shadow texture (shared). */
  private getShadowTexture(): THREE.Texture {
    if (this.shadowTexture) return this.shadowTexture
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 128
    const g = canvas.getContext('2d')
    if (!g) throw new Error('Shadow canvas unavailable')
    const gradient = g.createRadialGradient(64, 64, 6, 64, 64, 62)
    gradient.addColorStop(0, 'rgba(0,0,0,0.85)')
    gradient.addColorStop(0.55, 'rgba(0,0,0,0.4)')
    gradient.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = gradient
    g.fillRect(0, 0, 128, 128)
    this.shadowTexture = new THREE.CanvasTexture(canvas)
    return this.shadowTexture
  }

  private groundPosition(token: Token): Vec3 {
    if (token.progress === YARD_PROGRESS) {
      return this.yardSlotWorld(token.owner, slotIndexOf(token.id))
    }
    if (token.progress === FINISH_PROGRESS) {
      const angle = (slotIndexOf(token.id) / 4) * Math.PI * 2 + Math.PI / 4
      return { x: Math.cos(angle) * 0.85, y: TILE_Y + 0.02, z: Math.sin(angle) * 0.85 }
    }
    const [row, col] = gridCellFor(token.owner, token.progress)
    return { x: col - 7, y: TILE_Y, z: row - 7 }
  }

  private yardSlotWorld(color: PlayerColor, slot: number): Vec3 {
    const origin = YARD_ORIGIN[color]
    const [slotRow, slotCol] = must(YARD_SLOT_OFFSETS[slot % 4], 'yard slot')
    const dr = designYardOffset(slotRow)
    const dc = designYardOffset(slotCol)
    return { x: origin.col + dc - 7.5, y: 0.23, z: origin.row + dr - 7.5 }
  }

  // ---------- Highlights & hover preview ----------

  /**
   * Highlight movable pieces with pulsing rings in the player's color,
   * a gentle lift/bounce, ghost tiles on target squares, and enable the
   * hover path preview.
   */
  setHighlights(state: GameState, moves: readonly Move[]): void {
    this.clearHighlights()
    this.highlightState = state
    this.highlightMoves = moves
    const color = state.currentTurn
    this.highlightColor = THEME[color].main

    for (const move of moves) {
      const mesh = this.tokenMeshes.get(move.tokenId)
      if (!mesh) continue

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.46, 0.62, 32),
        new THREE.MeshBasicMaterial({
          color: this.highlightColor,
          transparent: true,
          opacity: 0.9,
          side: THREE.DoubleSide
        })
      )
      ring.rotation.x = -Math.PI / 2
      ring.position.set(mesh.position.x, TILE_Y + 0.02, mesh.position.z)
      this.world.add(ring)
      this.rings.push(ring)

      // Gentle scale pulse on the piece (plan view: lift is invisible).
      if (!this.reduceMotion) {
        gsap.to(mesh.scale, {
          x: 1.14,
          y: 1.14,
          z: 1.14,
          duration: 0.45,
          yoyo: true,
          repeat: -1,
          ease: 'sine.inOut'
        })
      }

      // Ghost tile on the target square.
      const dest = this.destinationPoint(move)
      if (dest) {
        const ghost = new THREE.Mesh(
          new THREE.BoxGeometry(0.8, 0.06, 0.8),
          new THREE.MeshBasicMaterial({
            color: this.highlightColor,
            transparent: true,
            opacity: 0.3
          })
        )
        ghost.position.set(dest.x, TILE_Y + 0.03, dest.z)
        this.world.add(ghost)
        this.ghosts.push(ghost)
      }
    }
  }

  clearHighlights(): void {
    for (const ring of this.rings) {
      this.world.remove(ring)
      ;(ring.material as THREE.Material).dispose()
    }
    this.rings = []
    for (const ghost of this.ghosts) {
      this.world.remove(ghost)
      ;(ghost.material as THREE.Material).dispose()
    }
    this.ghosts = []
    // Stop any highlight pulse tweens and settle pieces.
    for (const mesh of this.tokenMeshes.values()) {
      gsap.killTweensOf(mesh.position)
      gsap.killTweensOf(mesh.scale)
      mesh.scale.set(1, 1, 1)
    }
    this.highlightState = null
    this.highlightMoves = []
    this.clearHoverDots()
  }

  private destinationPoint(move: Move): Vec3 | null {
    const token = this.highlightState?.tokens.find((t) => t.id === move.tokenId)
    if (!token) return null
    if (move.to === FINISH_PROGRESS) {
      const angle = (slotIndexOf(token.id) / 4) * Math.PI * 2 + Math.PI / 4
      return { x: Math.cos(angle) * 0.85, y: TILE_Y, z: Math.sin(angle) * 0.85 }
    }
    const [row, col] = gridCellFor(token.owner, move.to)
    return { x: col - 7, y: TILE_Y, z: row - 7 }
  }

  private handleHover(event: PointerEvent): void {
    if (this.rings.length === 0 || !this.highlightState) {
      this.canvas.style.cursor = ''
      return
    }
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
    this.raycaster.setFromCamera(this.pointer, this.camera)

    const candidates = [...this.tokenMeshes.entries()]
      .filter(([id]) => this.highlightMoves.some((m) => m.tokenId === id))
      .map(([, mesh]) => mesh)
    const hits = this.raycaster.intersectObjects(candidates, true)

    let tokenId: string | null = null
    if (hits.length > 0) {
      let obj: THREE.Object3D | null = hits[0]?.object ?? null
      while (obj && typeof obj.userData.tokenId !== 'string') obj = obj.parent
      tokenId = typeof obj?.userData.tokenId === 'string' ? obj.userData.tokenId : null
    }

    this.canvas.style.cursor = tokenId ? 'pointer' : ''
    if (tokenId !== this.hoveredTokenId) {
      this.hoveredTokenId = tokenId
      this.clearHoverDots()
      if (tokenId && this.highlightState) {
        const move = this.highlightMoves.find((m) => m.tokenId === tokenId)
        if (move) this.showPathDots(move)
      }
    }
  }

  /** Small dots previewing the hop path of the hovered piece. */
  private showPathDots(move: Move): void {
    if (!this.highlightState) return
    const waypoints = this.waypointsFor(this.highlightState, move)
    const step = Math.max(1, Math.floor(waypoints.length / 8))
    for (let i = step; i < waypoints.length; i += step) {
      const p = waypoints[i]
      if (!p) continue
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.09, 10, 8),
        new THREE.MeshBasicMaterial({ color: this.highlightColor, transparent: true, opacity: 0.6 })
      )
      dot.position.set(p.x, TILE_Y + 0.15, p.z)
      this.world.add(dot)
      this.hoverDots.push(dot)
    }
  }

  private clearHoverDots(): void {
    for (const dot of this.hoverDots) {
      this.world.remove(dot)
      ;(dot.material as THREE.Material).dispose()
    }
    this.hoverDots = []
    this.hoveredTokenId = null
  }

  // ---------- Animations (GSAP) ----------

  private hopDuration(): number {
    return this.reduceMotion ? 0.09 : HOP_DURATION
  }

  /**
   * Plays a move as square-by-square hops with squash landings; captured
   * pieces are knocked up and fly back to their yards. Resolves when done.
   * onStep(step, total) fires at the start of each hop (for piano notes).
   */
  playMove(
    state: GameState,
    move: Move,
    onStep?: (step: number, total: number) => void
  ): Promise<void> {
    return new Promise((resolve) => {
      const mesh = this.tokenMeshes.get(move.tokenId)
      if (!mesh) {
        resolve()
        return
      }
      const waypoints = this.waypointsFor(state, move)
      if (waypoints.length < 2) {
        resolve()
        return
      }

      this.clearHighlights()
      const total = waypoints.length - 1
      let settled = false
      const last = waypoints[waypoints.length - 1]
      const finish = (): void => {
        if (settled) return
        settled = true
        if (last) mesh.position.set(last.x, last.y, last.z)
        mesh.scale.set(1, 1, 1)
        mesh.rotation.y = 0
        this.moveShadowTo(move.tokenId, last?.x ?? mesh.position.x, last?.z ?? mesh.position.z, 0)
        resolve()
      }
      const guard = window.setTimeout(finish, this.reduceMotion ? 2500 : 6000)

      const tl = gsap.timeline({
        onComplete: () => {
          window.clearTimeout(guard)
          finish()
        }
      })

      const leavingYard = move.from === YARD_PROGRESS
      if (leavingYard && !this.reduceMotion) {
        // Spring up out of the socket before the first hop.
        tl.to(mesh.scale, { y: 1.25, duration: 0.12, ease: 'power2.out' })
        tl.to(mesh.scale, { y: 1, duration: 0.12, ease: 'power2.in' })
      }

      for (let i = 0; i < total; i++) {
        const a = waypoints[i]
        const b = waypoints[i + 1]
        if (!a || !b) continue
        const seg = { t: 0 }
        const arc = i === 0 && leavingYard ? HOP_HEIGHT * 2.2 : HOP_HEIGHT
        tl.call(() => onStep?.(i, total))
        tl.to(seg, {
          t: 1,
          duration: this.hopDuration(),
          ease: 'sine.inOut',
          onUpdate: () => {
            mesh.position.x = a.x + (b.x - a.x) * seg.t
            mesh.position.z = a.z + (b.z - a.z) * seg.t
            const lift = Math.sin(Math.PI * seg.t) * arc
            mesh.position.y = a.y + (b.y - a.y) * seg.t + lift
            // Plan view: convey the hop via a scale swell + shrinking shadow.
            const swell = 1 + 0.24 * Math.sin(Math.PI * seg.t)
            mesh.scale.set(swell, swell, swell)
            this.moveShadowTo(move.tokenId, mesh.position.x, mesh.position.z, lift)
          }
        })
        if (!this.reduceMotion) {
          // Tiny squash on landing (easeOutBack pops it back).
          tl.to(mesh.scale, { y: 0.78, x: 1.12, z: 1.12, duration: 0.05, ease: 'power2.out' })
          tl.to(mesh.scale, { y: 1, x: 1, z: 1, duration: 0.12, ease: 'back.out(3)' })
        }
      }

      // Landing effects.
      const destination = this.destinationPoint(move)
      tl.call(() => {
        if (move.captures.length > 0) this.shake(3)
        if (destination && this.isSafeDestination(move)) this.shimmerStarAt(destination)
      })

      for (const capId of move.captures) {
        const victim = this.tokenMeshes.get(capId)
        const token = state.tokens.find((t) => t.id === capId)
        if (!victim || !token) continue
        const dest = this.yardSlotWorld(token.owner, slotIndexOf(capId))
        const from = { x: victim.position.x, y: victim.position.y, z: victim.position.z }
        const cp = { t: 0 }
        tl.to(
          cp,
          {
            t: 1,
            duration: this.reduceMotion ? 0.25 : 0.7,
            ease: 'power2.in',
            onUpdate: () => {
              victim.position.x = from.x + (dest.x - from.x) * cp.t
              victim.position.z = from.z + (dest.z - from.z) * cp.t
              victim.position.y = from.y + (dest.y - from.y) * cp.t + Math.sin(Math.PI * cp.t) * 1.8
              victim.rotation.y = cp.t * Math.PI * 4
            },
            onComplete: () => {
              victim.rotation.y = 0
              this.moveShadowTo(capId, dest.x, dest.z, 0)
            }
          },
          '>0.05'
        )
      }

      // Reaching home: brief spiral flourish.
      if (move.to === FINISH_PROGRESS && !this.reduceMotion) {
        tl.to(mesh.rotation, { y: Math.PI * 2, duration: 0.4, ease: 'power2.out' }, '<')
      }
    })
  }

  private isSafeDestination(move: Move): boolean {
    if (!this.highlightState) return false
    const token = this.highlightState.tokens.find((t) => t.id === move.tokenId)
    if (!token || move.to > 50) return false
    const idx = trackIndexOf(token.owner, move.to)
    // Shimmer only on star cells (not start cells).
    return isSafeIndex(idx) && !Object.values(START_INDEX).includes(idx)
  }

  private shimmerStarAt(p: Vec3): void {
    const star = this.starMeshes.find(
      (s) => Math.abs(s.position.x - p.x) < 0.5 && Math.abs(s.position.z - p.z) < 0.5
    )
    if (!star) return
    const mat = star.material as THREE.MeshStandardMaterial
    gsap.fromTo(
      mat,
      { emissiveIntensity: 0 },
      {
        emissive: new THREE.Color(PALETTE.brass),
        emissiveIntensity: 1.4,
        duration: 0.3,
        yoyo: true,
        repeat: 1,
        onComplete: () => {
          mat.emissiveIntensity = 0
        }
      }
    )
  }

  private waypointsFor(state: GameState, move: Move): Vec3[] {
    const token = state.tokens.find((t) => t.id === move.tokenId)
    if (!token) return []

    const points: Vec3[] = []
    if (move.from === YARD_PROGRESS) {
      points.push(this.yardSlotWorld(token.owner, slotIndexOf(token.id)))
    } else {
      const [r, c] = gridCellFor(token.owner, move.from)
      points.push({ x: c - 7, y: TILE_Y, z: r - 7 })
    }

    const trackEnd = Math.min(move.to, 50)
    for (let p = move.from + 1; p <= trackEnd; p++) {
      const [r, c] = gridCellFor(token.owner, p)
      points.push({ x: c - 7, y: TILE_Y, z: r - 7 })
    }

    if (move.to > 50) {
      for (let p = HOME_START; p < FINISH_PROGRESS && p <= move.to; p++) {
        const [r, c] = gridCellFor(token.owner, p)
        points.push({ x: c - 7, y: TILE_Y, z: r - 7 })
      }
      if (move.to === FINISH_PROGRESS) {
        const angle = (slotIndexOf(token.id) / 4) * Math.PI * 2 + Math.PI / 4
        points.push({ x: Math.cos(angle) * 0.85, y: TILE_Y + 0.02, z: Math.sin(angle) * 0.85 })
      }
    }
    return points
  }

  /**
   * 3D dice throw: the die is thrown from the current player's yard,
   * tumbles in the air, bounces twice (clack per bounce), rolls to a stop
   * showing `value` with a small settle wobble, then a ring in the player's
   * color pulses out, the result face glows and the die fades away so it
   * never hides pieces. onLand fires when the die rests showing the result.
   * The motion is a pure function of time (see planDiceThrow), driven by one
   * GSAP tween with a timer fallback.
   */
  playDice(value: DiceValue, color: PlayerColor, options: DiceAnimOptions = {}): Promise<void> {
    return new Promise((resolve) => {
      const reduce = this.reduceMotion
      const materials = buildDiceMaterials(this.getDiceEnvMap()) // fresh per roll: safe to mutate emissive
      const geometry = new RoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, 5, DIE_RADIUS)
      const mesh = new THREE.Mesh(geometry, materials)
      mesh.castShadow = false // the soft blob below reads better under the tilted pose
      this.world.add(mesh)
      this.diceMeshes.push(mesh)

      // Soft contact shadow: drifts away from the sun and spreads with height.
      const blob = new THREE.Mesh(
        new THREE.PlaneGeometry(2.2, 2.2),
        new THREE.MeshBasicMaterial({
          map: this.getShadowTexture(),
          transparent: true,
          opacity: 0,
          depthWrite: false
        })
      )
      blob.rotation.x = -Math.PI / 2
      blob.position.y = TILE_Y + 0.012
      this.world.add(blob)

      // Throw from the roller's yard to a slightly random spot in the center,
      // landing at a corner-on angle so three faces show.
      const origin = YARD_ORIGIN[color]
      const start = { x: (origin.col + 3 - 7.5) * 0.9, z: (origin.row + 3 - 7.5) * 0.9 }
      const restAngle = Math.random() * Math.PI * 2
      const restR = 0.15 + Math.random() * 0.3
      const rest = { x: Math.cos(restAngle) * restR, z: Math.sin(restAngle) * restR }
      const yaw =
        Math.floor(Math.random() * 4) * (Math.PI / 2) + Math.PI / 4 + (Math.random() - 0.5) * 0.4
      const plan = planDiceThrow(
        value,
        reduce ? rest : start,
        rest,
        yaw,
        Math.random() < 0.5 ? -1 : 1,
        reduce
      )
      const pose: DicePose = { x: 0, y: 0, z: 0, h: 0, scale: 1, quat: new THREE.Quaternion() }
      const applyPose = (t: number): void => {
        plan.sample(t, pose)
        mesh.position.set(pose.x, pose.y, pose.z)
        mesh.quaternion.copy(pose.quat)
        mesh.scale.setScalar(pose.scale)
        blob.position.x = pose.x - pose.h * 0.32 + 0.12
        blob.position.z = pose.z - pose.h * 0.25 + 0.22
        blob.scale.setScalar(1 + pose.h * 0.18)
        ;(blob.material as THREE.MeshBasicMaterial).opacity = 0.55 / (1 + pose.h * 0.45)
      }
      applyPose(0)

      let settled = false
      const cleanup = (): void => {
        if (settled) return
        settled = true
        this.world.remove(mesh)
        this.world.remove(blob)
        this.diceMeshes = this.diceMeshes.filter((d) => d !== mesh)
        geometry.dispose()
        for (const m of materials) m.dispose()
        ;(blob.material as THREE.Material).dispose()
        blob.geometry.dispose()
        resolve()
      }
      const guard = window.setTimeout(cleanup, (plan.tRest + 2) * 1000)

      const tl = gsap.timeline({
        onComplete: () => {
          window.clearTimeout(guard)
          cleanup()
        }
      })
      const clock = { t: 0 }
      tl.to(
        clock,
        { t: plan.tRest, duration: plan.tRest, ease: 'none', onUpdate: () => applyPose(clock.t) },
        0
      )
      plan.impacts.forEach((at, i) => {
        tl.call(() => options.onBounce?.([1, 0.6, 0.35][i] ?? 0.35), [], at)
      })

      // Landing: player-colored ring pulse, tiny shake, result face glow.
      tl.call(
        () => {
          applyPose(plan.tRest)
          options.onLand?.()
          this.spawnRipple(rest.x, rest.z, THEME[color].main)
          this.shake(reduce ? 0 : 1.5)
        },
        [],
        plan.tRest
      )
      const topMaterial = materials[DICE_FACE_ORDER.indexOf(value)]
      if (topMaterial instanceof THREE.MeshStandardMaterial) {
        topMaterial.emissive.setHex(THEME[color].main)
        topMaterial.emissiveIntensity = 0
        tl.to(topMaterial, { emissiveIntensity: 0.22, duration: 0.2 }, plan.tRest)
        tl.to(topMaterial, { emissiveIntensity: 0, duration: 0.35 }, '>+0.35')
      }

      // Shrink + fade out so it never hides the center for long.
      const fadeAt = plan.tRest + (reduce ? 0.35 : 0.75)
      for (const m of materials) m.transparent = true
      tl.to(mesh.scale, { x: 0.01, y: 0.01, z: 0.01, duration: 0.3, ease: 'back.in' }, fadeAt)
      tl.to(blob.material as THREE.MeshBasicMaterial, { opacity: 0, duration: 0.3 }, fadeAt)
    })
  }

  /**
   * Builds the die's reflection map and compiles its shaders up front, so the
   * first roll doesn't stutter. The materials are kept (not disposed) because
   * disposing them would release the cached shader program.
   */
  private warmUpDice(): void {
    const materials = buildDiceMaterials(this.getDiceEnvMap())
    for (const m of materials) m.transparent = true // match the rolls' shader variant
    const geometry = new RoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, 5, DIE_RADIUS)
    const mesh = new THREE.Mesh(geometry, materials)
    this.world.add(mesh)
    this.renderer.compile(this.scene, this.camera)
    this.world.remove(mesh)
    geometry.dispose()
    this.diceMaterials = materials
  }

  private getDiceEnvMap(): THREE.Texture {
    if (this.diceEnvMap) return this.diceEnvMap
    const pmrem = new THREE.PMREMGenerator(this.renderer)
    const room = new RoomEnvironment()
    this.diceEnvMap = pmrem.fromScene(room, 0.04).texture
    room.dispose()
    pmrem.dispose()
    return this.diceEnvMap
  }

  private ripple: THREE.Mesh | null = null

  private spawnRipple(x = 0, z = 0, color: number = PALETTE.brass): void {
    if (this.reduceMotion) return
    if (this.ripple) {
      this.world.remove(this.ripple)
      ;(this.ripple.material as THREE.Material).dispose()
    }
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.22, 1.36, 64),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false
      })
    )
    ring.rotation.x = -Math.PI / 2
    ring.position.set(x, TILE_Y + 0.03, z)
    this.world.add(ring)
    this.ripple = ring
    gsap.to(ring.scale, { x: 1.6, y: 1.6, duration: 0.7, ease: 'power2.out' })
    gsap.to(ring.material as THREE.MeshBasicMaterial, {
      opacity: 0,
      duration: 0.7,
      ease: 'power2.out',
      onComplete: () => {
        this.world.remove(ring)
        ;(ring.material as THREE.Material).dispose()
        if (this.ripple === ring) this.ripple = null
      }
    })
  }

  /** Briefly glow a player's yard (turn change / victory). */
  glowYard(color: PlayerColor, ms = 900): void {
    const yard = this.yardMeshes.get(color)
    if (!yard) return
    const mat = yard.material as THREE.MeshStandardMaterial
    const original = mat.emissive.clone()
    gsap.fromTo(
      mat,
      { emissiveIntensity: 0 },
      {
        emissive: new THREE.Color(THEME[color].main),
        emissiveIntensity: 0.7,
        duration: ms / 2000,
        yoyo: true,
        repeat: 1,
        onComplete: () => {
          mat.emissive.copy(original)
          mat.emissiveIntensity = 0
        }
      }
    )
  }

  /** Brief camera shake (world jitter in pixels, applied without drift). */
  shake(px: number): void {
    if (this.reduceMotion || px <= 0) return
    this.shakeAmp = px * 0.02
    gsap.to(this, { shakeAmp: 0, duration: 0.12, ease: 'power2.out' })
  }

  /** Confetti rain in the winner's colors. */
  celebrate(color: PlayerColor): void {
    if (this.reduceMotion) return
    this.clearConfetti()
    const count = 500
    const positions = new Float32Array(count * 3)
    const colors = new Float32Array(count * 3)
    const velocities = new Float32Array(count)
    const phases = new Float32Array(count)
    const palette = [THEME[color].main, THEME[color].light, PALETTE.brass, 0xffffff]
    const tint = new THREE.Color()

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 17
      positions[i * 3 + 1] = 5 + Math.random() * 11
      positions[i * 3 + 2] = (Math.random() - 0.5) * 17
      velocities[i] = 1.6 + Math.random() * 2.4
      phases[i] = Math.random() * Math.PI * 2
      tint.setHex(must(palette[i % palette.length], 'palette'))
      colors[i * 3] = tint.r
      colors[i * 3 + 1] = tint.g
      colors[i * 3 + 2] = tint.b
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ size: 0.16, vertexColors: true, transparent: true })
    )
    this.world.add(points)
    this.confettiState = { points, velocities, phases, start: performance.now() }
  }

  private clearConfetti(): void {
    if (!this.confettiState) return
    this.world.remove(this.confettiState.points)
    this.confettiState.points.geometry.dispose()
    ;(this.confettiState.points.material as THREE.Material).dispose()
    this.confettiState = null
  }

  // ---------- Input ----------

  private screenRay(event: MouseEvent | PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect()
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
  }

  private pickToken(): string | null {
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const candidates = [...this.tokenMeshes.values()].filter((g) =>
      this.highlightMoves.some((m) => m.tokenId === g.userData.tokenId)
    )
    const hits = this.raycaster.intersectObjects(candidates, true)
    if (hits.length === 0) return null
    let obj: THREE.Object3D | null = hits[0]?.object ?? null
    while (obj && typeof obj.userData.tokenId !== 'string') obj = obj.parent
    return typeof obj?.userData.tokenId === 'string' ? obj.userData.tokenId : null
  }

  private handleClick(event: MouseEvent): void {
    if (this.pressAt) {
      const moved = Math.hypot(event.clientX - this.pressAt.x, event.clientY - this.pressAt.y)
      if (moved > 6) return
    }
    if (this.highlightMoves.length === 0 || !this.onTokenClick) return
    this.screenRay(event)
    const id = this.pickToken()
    if (id) this.onTokenClick(id)
  }

  private projectToScreen(worldPos: THREE.Vector3): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect()
    const v = worldPos.clone().project(this.camera)
    return {
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height
    }
  }

  /** Screen (CSS pixel) position of a token — used by automated tests. */
  screenPositionOf(tokenId: string): { x: number; y: number } | null {
    const mesh = this.tokenMeshes.get(tokenId)
    if (!mesh) return null
    const worldPos = new THREE.Vector3()
    mesh.getWorldPosition(worldPos)
    return this.projectToScreen(worldPos)
  }

  /** Screen position above the board center — for the dice number popup. */
  centerScreenPosition(): { x: number; y: number } {
    return this.projectToScreen(new THREE.Vector3(0, 2.2, 0))
  }

  // ---------- Frame ----------

  render(nowMs: number): void {
    const dt = Math.min(0.05, (nowMs - this.lastRenderNow) / 1000)
    this.lastRenderNow = nowMs

    this.controls.update()

    // Camera shake: absolute world jitter each frame (no drift), reset after.
    if (this.shakeAmp > 0.001) {
      this.scene.position.set(
        (Math.random() - 0.5) * this.shakeAmp,
        (Math.random() - 0.5) * this.shakeAmp,
        0
      )
    } else if (this.scene.position.x !== 0 || this.scene.position.y !== 0) {
      this.scene.position.set(0, 0, 0)
    }

    // Pulsing highlight rings.
    this.rings.forEach((ring, i) => {
      const pulse = 0.5 + 0.5 * Math.sin(nowMs / 170 + i * 0.7)
      ring.scale.setScalar(1 + 0.16 * pulse)
      ;(ring.material as THREE.MeshBasicMaterial).opacity = 0.5 + 0.45 * pulse
    })
    this.ghosts.forEach((ghost, i) => {
      ;(ghost.material as THREE.MeshBasicMaterial).opacity =
        0.2 + 0.15 * (0.5 + 0.5 * Math.sin(nowMs / 220 + i))
    })

    // Confetti fall.
    const confetti = this.confettiState
    if (confetti) {
      const attr = confetti.points.geometry.getAttribute('position') as THREE.BufferAttribute
      const arr = attr.array as Float32Array
      for (let i = 0; i < confetti.velocities.length; i++) {
        const v = confetti.velocities[i] ?? 0
        const phase = confetti.phases[i] ?? 0
        const y = (arr[i * 3 + 1] ?? 0) - v * dt * 2.2
        arr[i * 3 + 1] = y < -0.5 ? 9 + Math.random() * 6 : y
        arr[i * 3] = (arr[i * 3] ?? 0) + Math.sin(nowMs / 400 + phase) * dt * 0.9
        arr[i * 3 + 2] = (arr[i * 3 + 2] ?? 0) + Math.cos(nowMs / 500 + phase) * dt * 0.9
      }
      attr.needsUpdate = true
      if (nowMs - confetti.start > 9000) this.clearConfetti()
    }

    this.renderer.render(this.scene, this.camera)
  }
}

// ---------- Geometry helpers ----------

/** Rounded-rectangle THREE.Shape centered on the origin (quadratic corners). */
function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const shape = new THREE.Shape()
  const x = -w / 2
  const y = -h / 2
  const radius = Math.min(r, w / 2, h / 2)
  shape.moveTo(x + radius, y)
  shape.lineTo(x + w - radius, y)
  shape.quadraticCurveTo(x + w, y, x + w, y + radius)
  shape.lineTo(x + w, y + h - radius)
  shape.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  shape.lineTo(x + radius, y + h)
  shape.quadraticCurveTo(x, y + h, x, y + h - radius)
  shape.lineTo(x, y + radius)
  shape.quadraticCurveTo(x, y, x + radius, y)
  return shape
}

/**
 * Remap engine yard-slot offsets (1.7 / 4.3) to the design's tighter spacing
 * (slot centres 1.88 units apart instead of 2.6): 3 + (o - 3) * 0.724.
 * Applied here rather than in board.ts so pawns and slot art stay in sync.
 */
function designYardOffset(o: number): number {
  return 3 + (o - 3) * 0.724
}

/** Flat arrow outline pointing +y: thin shaft + head, ~0.44 long (design: 26px arrow on a 56px cell). */
function arrowShape(): THREE.Shape {
  const s = new THREE.Shape()
  s.moveTo(-0.045, -0.22)
  s.lineTo(-0.045, 0.04)
  s.lineTo(-0.12, 0.04)
  s.lineTo(0, 0.22)
  s.lineTo(0.12, 0.04)
  s.lineTo(0.045, 0.04)
  s.lineTo(0.045, -0.22)
  s.closePath()
  return s
}

/**
 * Extruded rounded box with a soft bevel: spans x/z of (w, d) and
 * y from 0 (bottom) to h (top, including bevels).
 */
function roundedExtrude(
  w: number,
  d: number,
  h: number,
  radius: number,
  bevel: number
): THREE.ExtrudeGeometry {
  const shape = roundedRectShape(w - bevel * 2, d - bevel * 2, radius)
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, h - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 6
  })
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, bevel, 0)
  return geo
}

/** Darken a hex color (used for the keycap skirt under each tile). */
function darken(hex: number, factor: number): number {
  const r = Math.round(((hex >> 16) & 0xff) * factor)
  const g = Math.round(((hex >> 8) & 0xff) * factor)
  const b = Math.round((hex & 0xff) * factor)
  return (r << 16) | (g << 8) | b
}

// ---------- Helpers ----------

function isStarIndex(index: number): boolean {
  return ALL_COLORS.some((c) => {
    const start = START_INDEX[c]
    return index === (start + 8) % 52
  })
}

function starShape(outer: number, inner: number): THREE.Shape {
  const shape = new THREE.Shape()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner
    // Start at +π/2 so the first point (a tip) faces the top of the screen
    // after the mesh is laid flat with rotation.x = -π/2.
    const angle = Math.PI / 2 + (i * Math.PI) / 5
    const x = Math.cos(angle) * r
    const y = Math.sin(angle) * r
    if (i === 0) shape.moveTo(x, y)
    else shape.lineTo(x, y)
  }
  shape.closePath()
  return shape
}

/** Ivory face with recessed black pips: inner shading plus a lit lower rim. */
function diceFaceTexture(value: DiceValue): THREE.CanvasTexture {
  const S = 256
  const canvas = document.createElement('canvas')
  canvas.width = S
  canvas.height = S
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Dice canvas 2D unavailable')
  g.fillStyle = '#FBF8F1'
  g.fillRect(0, 0, S, S)
  const r = value === 1 ? 34 : 25
  for (const [px, py] of must(DICE_PIPS[value], 'dice pips')) {
    const x = px * S
    const y = py * S
    g.beginPath()
    g.arc(x + 1.5, y + 2, r + 2, 0, Math.PI * 2)
    g.fillStyle = 'rgba(255,255,255,0.9)'
    g.fill()
    const grad = g.createRadialGradient(x - r * 0.25, y - r * 0.3, r * 0.1, x, y, r)
    grad.addColorStop(0, '#05060A')
    grad.addColorStop(0.7, '#12141B')
    grad.addColorStop(1, '#2A2F40')
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
    g.fillStyle = grad
    g.fill()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

/** Glossy ivory die faces (material order matches DICE_FACE_ORDER). */
function buildDiceMaterials(envMap: THREE.Texture): THREE.MeshPhysicalMaterial[] {
  return DICE_FACE_ORDER.map(
    (value) =>
      new THREE.MeshPhysicalMaterial({
        map: diceFaceTexture(value),
        roughness: 0.34,
        clearcoat: 0.7,
        clearcoatRoughness: 0.18,
        envMap,
        envMapIntensity: 0.32
      })
  )
}

interface DicePose {
  x: number
  y: number
  z: number
  /** Height above the resting pose (drives size, shadow drift and spread). */
  h: number
  scale: number
  quat: THREE.Quaternion
}

const smoothstep = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))

/**
 * Plans a throw from `start` to `rest` (board x/z) ending with `value` up and
 * spun `yaw` about +y. The pose is a pure function of time:
 *   rotation = tilt · roll(about up×dir, matches distance travelled) ·
 *              tumble(about dir, dies out by the first bounce) · end pose
 * so the die always lands exactly on the rolled face. With `reduce`, it just
 * drops a short way with no travel or tumble.
 */
function planDiceThrow(
  value: DiceValue,
  start: { x: number; z: number },
  rest: { x: number; z: number },
  yaw: number,
  spinSign: number,
  reduce: boolean
): { sample: (t: number, out: DicePose) => DicePose; impacts: number[]; tRest: number } {
  const up = new THREE.Vector3(0, 1, 0)
  const [ex, ey, ez] = must(DICE_EULER[value], 'dice euler')
  const qEnd = new THREE.Quaternion()
    .setFromAxisAngle(up, yaw)
    .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(ex, ey, ez)))
  const qTilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), DIE_TILT)

  if (reduce) {
    const tRest = 0.3
    return {
      impacts: [tRest],
      tRest,
      sample: (t, out) => {
        const k = Math.min(1, t / tRest)
        out.h = 1.2 * (1 - k * k)
        out.x = rest.x
        out.z = rest.z
        out.y = TILE_Y + DIE_LIFT + out.h
        out.scale = 1 + out.h * 0.08
        out.quat.copy(qTilt).multiply(qEnd)
        return out
      }
    }
  }

  const dx = rest.x - start.x
  const dz = rest.z - start.z
  const dist = Math.hypot(dx, dz) || 1
  const dir = new THREE.Vector3(dx / dist, 0, dz / dist)
  const rollAxis = new THREE.Vector3().crossVectors(up, dir).normalize()
  const totalRoll = Math.max(dist / DIE_ROLL_R, Math.PI * 2.5)
  const tumble0 = spinSign * Math.PI * 1.5
  const tMove = DIE_T_REST - DIE_T.wobble
  const b1End = DIE_T.fall + DIE_T.b1
  const b2End = b1End + DIE_T.b2
  const qRoll = new THREE.Quaternion()
  const qTumble = new THREE.Quaternion()

  return {
    impacts: [DIE_T.fall, b1End, b2End],
    tRest: DIE_T_REST,
    sample: (t, out) => {
      const u = Math.min(1, t / tMove)
      const s = 1 - Math.pow(1 - u, 2.2) // decelerating travel
      let h = 0
      if (t < DIE_T.fall) {
        const k = t / DIE_T.fall
        h = DIE_DROP_H * (1 - k * k)
      } else if (t < b1End) {
        const k = (t - DIE_T.fall) / DIE_T.b1
        h = 4 * DIE_BOUNCE_H[0] * k * (1 - k)
      } else if (t < b2End) {
        const k = (t - b1End) / DIE_T.b2
        h = 4 * DIE_BOUNCE_H[1] * k * (1 - k)
      }
      let wobble = 0
      if (t > tMove && t < DIE_T_REST) {
        const k = (t - tMove) / DIE_T.wobble
        wobble = 0.16 * Math.sin(k * Math.PI * 3) * (1 - k)
      }
      const tumble = tumble0 * (1 - smoothstep(t / (DIE_T.fall + DIE_T.b1 * 0.6)))
      qRoll.setFromAxisAngle(rollAxis, (s - 1) * totalRoll + wobble)
      qTumble.setFromAxisAngle(dir, tumble)
      out.quat.copy(qTilt).multiply(qRoll).multiply(qTumble).multiply(qEnd)
      out.x = start.x + dx * s
      out.z = start.z + dz * s
      out.h = h
      out.y = TILE_Y + DIE_LIFT + h
      out.scale = 1 + h * 0.08 // ortho camera: height reads as size
      return out
    }
  }
}

/** Floating yard name label (always faces the camera). */
function makeLabelTexture(color: PlayerColor, name?: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const g = canvas.getContext('2d')
  if (!g) throw new Error('Label canvas unavailable')
  const text = name ?? color.charAt(0).toUpperCase() + color.slice(1)

  g.clearRect(0, 0, 512, 128)
  // Rounded pill background.
  const r = 40
  g.beginPath()
  g.roundRect(56, 24, 400, 80, r)
  g.fillStyle = 'rgba(18, 20, 27, 0.82)'
  g.fill()
  g.strokeStyle = THEME[color].hex
  g.lineWidth = 5
  g.stroke()

  g.fillStyle = '#F3F1EA'
  g.font = '600 44px system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text.slice(0, 14), 256, 66)

  const texture = new THREE.CanvasTexture(canvas)
  texture.anisotropy = 4
  return texture
}
