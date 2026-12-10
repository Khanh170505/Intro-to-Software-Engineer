import { useEffect, useRef, useState } from 'react'

// Cảnh 3D trang trí: bo mạch kiểu Arduino, hộp thiết bị và vòng quỹ đạo, dựng hoàn toàn bằng hình khối
// nên không cần tải mô hình. Three.js chỉ được tải khi khung hiển thị trên màn hình, vòng vẽ tạm dừng
// khi khung khuất hoặc tab bị ẩn, và chỉ vẽ một khung tĩnh khi người dùng bật giảm chuyển động.
function webglAvailable() {
  try {
    const canvas = document.createElement('canvas')
    return Boolean(window.WebGLRenderingContext && (canvas.getContext('webgl2') || canvas.getContext('webgl')))
  } catch {
    return false
  }
}

export default function Hero3D({ className = '' }) {
  const host = useRef(null)
  const [fallback, setFallback] = useState(false)

  useEffect(() => {
    const element = host.current
    if (!element) return
    if (!webglAvailable()) {
      setFallback(true)
      return
    }
    let disposed = false
    let cleanup = () => {}
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    async function start() {
      const { mountHero } = await import('./hero-scene.js')
      if (disposed) return
      cleanup = mountHero(element, reduce)
    }

    // Chỉ tải three.js khi khung sắp hiển thị.
    const gate = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      gate.disconnect()
      start().catch(() => setFallback(true))
    }, { rootMargin: '200px' })
    gate.observe(element)

    return () => {
      disposed = true
      gate.disconnect()
      cleanup()
    }
  }, [])

  return <div ref={host} className={'hero-3d ' + (fallback ? 'fallback ' : '') + className} aria-hidden="true" />
}
