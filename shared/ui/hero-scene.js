// Cảnh 3D dựng bằng hình khối, chỉ nhập các lớp cần dùng để giữ gói three.js nhỏ.
import { Group, MeshStandardMaterial, Mesh, BoxGeometry, InstancedMesh, Matrix4, SphereGeometry, IcosahedronGeometry, CylinderGeometry, TorusGeometry, MeshBasicMaterial, WebGLRenderer, SRGBColorSpace, Scene, PerspectiveCamera, HemisphereLight, DirectionalLight, PointLight } from 'three'

function buildScene(THREE) {
  const group = new THREE.Group()
  const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.15, ...extra })

  // Bo mạch
  const board = new THREE.Group()
  const pcb = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 2.2), mat(0x12805c, { roughness: 0.6 }))
  board.add(pcb)
  const chip = new THREE.Mesh(new THREE.BoxGeometry(1, 0.16, 0.5), mat(0x0d1b16, { roughness: 0.3 }))
  chip.position.set(0.3, 0.14, 0.2)
  board.add(chip)
  const usb = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.35, 0.55), mat(0xd7dee3, { metalness: 0.85, roughness: 0.25 }))
  usb.position.set(-1.35, 0.22, -0.55)
  board.add(usb)
  const jack = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.5), mat(0x111111))
  jack.position.set(-1.35, 0.25, 0.6)
  board.add(jack)
  const pinGeometry = new THREE.BoxGeometry(0.1, 0.18, 0.1)
  const pinMaterial = mat(0xf2c14e, { metalness: 0.9, roughness: 0.2 })
  const header = new THREE.InstancedMesh(pinGeometry, pinMaterial, 28)
  const matrix = new THREE.Matrix4()
  for (let index = 0; index < 28; index++) {
    const row = index < 14 ? -0.95 : 0.95
    matrix.setPosition(-0.9 + (index % 14) * 0.17, 0.15, row)
    header.setMatrixAt(index, matrix)
  }
  board.add(header)
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 16), new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x34d399, emissiveIntensity: 2 }))
  led.position.set(1.2, 0.12, -0.7)
  board.add(led)
  board.rotation.set(0.55, -0.6, 0.12)
  group.add(board)

  // Các khối thiết bị bay quanh
  const floaters = []
  const shapes = [
    [new THREE.BoxGeometry(0.7, 0.7, 0.7), 0x0ea5a0, [2.4, 1.2, -0.6]],
    [new THREE.IcosahedronGeometry(0.42, 0), 0x3b5bdb, [-2.3, 1.1, 0.4]],
    [new THREE.CylinderGeometry(0.22, 0.22, 0.9, 24), 0xf2c14e, [2.1, -1.2, 0.8]],
    [new THREE.TorusGeometry(0.32, 0.11, 14, 32), 0x7048e8, [-2.1, -1.3, -0.3]],
  ]
  for (const [geometry, color, position] of shapes) {
    const mesh = new THREE.Mesh(geometry, mat(color, { roughness: 0.35 }))
    mesh.position.set(...position)
    mesh.userData.base = position[1]
    floaters.push(mesh)
    group.add(mesh)
  }

  const orbit = new THREE.Mesh(new THREE.TorusGeometry(3.1, 0.012, 8, 120), new THREE.MeshBasicMaterial({ color: 0x9be8c7, transparent: true, opacity: 0.35 }))
  orbit.rotation.x = Math.PI / 2.4
  group.add(orbit)
  return { group, board, floaters, orbit, led }
}


export function mountHero(element, reduce) {
  const THREE = { Group, MeshStandardMaterial, Mesh, BoxGeometry, InstancedMesh, Matrix4, SphereGeometry, IcosahedronGeometry, CylinderGeometry, TorusGeometry, MeshBasicMaterial, WebGLRenderer, SRGBColorSpace, Scene, PerspectiveCamera, HemisphereLight, DirectionalLight, PointLight }
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  element.appendChild(renderer.domElement)
  renderer.domElement.setAttribute('aria-hidden', 'true')

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100)
  camera.position.set(0, 0.6, 8.2)
  scene.add(new THREE.HemisphereLight(0xdfffee, 0x0b2a20, 1.1))
  const key = new THREE.DirectionalLight(0xffffff, 2.2)
  key.position.set(4, 6, 5)
  scene.add(key)
  const rim = new THREE.PointLight(0x34d399, 18, 20)
  rim.position.set(-4, -2, 3)
  scene.add(rim)
  const parts = buildScene(THREE)
  scene.add(parts.group)

  const pointer = { x: 0, y: 0 }
  const onPointer = event => {
    const rect = element.getBoundingClientRect()
    pointer.x = ((event.clientX - rect.left) / rect.width - 0.5) * 2
    pointer.y = ((event.clientY - rect.top) / rect.height - 0.5) * 2
  }
  window.addEventListener('pointermove', onPointer, { passive: true })

  const resize = () => {
    const { width, height } = element.getBoundingClientRect()
    if (!width || !height) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.position.z = width < 520 ? 10.5 : 8.2
    camera.updateProjectionMatrix()
  }
  const resizer = new ResizeObserver(resize)
  resizer.observe(element)
  resize()

  let frame = 0
  let visible = true
  const started = performance.now()
  const render = () => {
    const t = (performance.now() - started) / 1000
    parts.group.rotation.y += ((pointer.x * 0.35) - parts.group.rotation.y) * 0.04
    parts.group.rotation.x += ((pointer.y * 0.18) - parts.group.rotation.x) * 0.04
    parts.board.rotation.y = -0.6 + Math.sin(t * 0.4) * 0.25
    parts.board.position.y = Math.sin(t * 0.9) * 0.12
    parts.floaters.forEach((mesh, index) => {
      mesh.rotation.x = t * (0.3 + index * 0.1)
      mesh.rotation.y = t * (0.4 + index * 0.07)
      mesh.position.y = mesh.userData.base + Math.sin(t * 1.1 + index) * 0.18
    })
    parts.orbit.rotation.z = t * 0.08
    parts.led.material.emissiveIntensity = 1.4 + Math.sin(t * 3) * 0.8
    renderer.render(scene, camera)
  }
  const loop = () => {
    render()
    if (visible && !document.hidden && !reduce) frame = requestAnimationFrame(loop)
  }
  const resume = () => {
    cancelAnimationFrame(frame)
    if (visible && !document.hidden) loop()
  }
  const watcher = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    resume()
  })
  watcher.observe(element)
  document.addEventListener('visibilitychange', resume)
  loop()

  return () => {
    cancelAnimationFrame(frame)
    watcher.disconnect()
    resizer.disconnect()
    document.removeEventListener('visibilitychange', resume)
    window.removeEventListener('pointermove', onPointer)
    scene.traverse(object => {
      object.geometry?.dispose()
      if (object.material) [object.material].flat().forEach(material => material.dispose())
    })
    renderer.dispose()
    renderer.domElement.remove()
  }
}
