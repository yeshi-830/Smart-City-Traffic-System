
import { useEffect, useMemo, useState } from 'react'
import './App.css'

const navItems = [
  { id: 'overview', label: 'Overview', icon: '▦' },
  { id: 'traffic', label: 'Traffic monitoring', icon: '⇄' },
  { id: 'signals', label: 'Traffic signals', icon: '◉' },
  { id: 'incidents', label: 'Incidents', icon: '!' },
  { id: 'reports', label: 'Reports', icon: '▤' },
]

function normalizeIntersection(item, index) {
  return {
    id: item.id ?? item.intersectionId ?? index,
    name: item.name ?? 'Unknown intersection',
    area: item.district ?? 'Unknown area',
    vehicles: Number(item.vehiclesPerHour ?? 0),
    dailyVehicles: Number(item.dailyVehicles ?? 0),
    speed: Number(item.speed ?? 0),
    level: item.congestion ?? 'Unknown',
    signal: item.signalPhase ?? 'Unknown',
    mode: item.mode ?? 'unknown',
    waitSeconds: Number(item.waitSeconds ?? 0),
  }
}

function extractIntersections(payload) {
  if (Array.isArray(payload)) return payload
  if (Array.isArray(payload?.intersections)) return payload.intersections
  if (Array.isArray(payload?.data)) return payload.data
  return []
}

function App() {
  const [activePage, setActivePage] = useState('overview')
  const [mapView, setMapView] = useState('3d')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [areaFilter, setAreaFilter] = useState('All')
  const [signalFilter, setSignalFilter] = useState('All')
  const [sortConfig, setSortConfig] = useState(null)

  const [roads, setRoads] = useState([])
  const [loading, setLoading] = useState(true)
  const [apiError, setApiError] = useState('')
  const [dataMode, setDataMode] = useState('simulated')
  const [lastUpdated, setLastUpdated] = useState(null)

  const [notice, setNotice] = useState('')
  const [mobileMenu, setMobileMenu] = useState(false)
  const [incidents, setIncidents] = useState([])
  const [recommendations, setRecommendations] = useState([])
  const [trend, setTrend] = useState([])
  const [trendSource, setTrendSource] = useState('modeled')
  const [forecast, setForecast] = useState(null)

  // Load intersections from the backend.
  async function loadIntersections(showLoading = false) {
    if (showLoading) setLoading(true)

    try {
      const response = await fetch('/api/dashboard')

      if (!response.ok) {
        throw new Error(`Server returned ${response.status}`)
      }

      const payload = await response.json()
      const intersections = extractIntersections(payload)

      if (!intersections.length) {
        throw new Error('The API returned no intersections.')
      }

      setRoads(intersections.map(normalizeIntersection))
      setIncidents(Array.isArray(payload.incidents) ? payload.incidents : [])
      setRecommendations(Array.isArray(payload.recommendations) ? payload.recommendations : [])
      setTrend(Array.isArray(payload.trend) ? payload.trend : [])
      setTrendSource(payload.trendSource ?? 'modeled')
      setForecast(payload.forecast ?? null)
      setDataMode(payload.dataMode ?? 'mixed')
      setApiError('')
      setLastUpdated(new Date())
    } catch (error) {
      setApiError(error.message || 'Could not load traffic data.')
    } finally {
      setLoading(false)
    }
  }

  // Initial API request and automatic server updates.
  useEffect(() => {
    loadIntersections(true)

    const eventSource = new EventSource('/api/events')

    eventSource.onmessage = (event) => {
      try {
        const dashboard = JSON.parse(event.data)

        if (dashboard.dataMode) {
          setDataMode(dashboard.dataMode)
        }

        const intersections = extractIntersections(dashboard)

        if (intersections.length) {
          setRoads(intersections.map(normalizeIntersection))
          setIncidents(Array.isArray(dashboard.incidents) ? dashboard.incidents : [])
          setRecommendations(Array.isArray(dashboard.recommendations) ? dashboard.recommendations : [])
          setTrend(Array.isArray(dashboard.trend) ? dashboard.trend : [])
          setTrendSource(dashboard.trendSource ?? 'modeled')
          setForecast(dashboard.forecast ?? null)
          setApiError('')
          setLastUpdated(new Date())
        }
      } catch {
        setApiError('Received an invalid update from the server.')
      }
    }

    eventSource.onerror = () => {
      setApiError('Live connection interrupted. Waiting for reconnection...')
    }

    return () => {
      eventSource.close()
    }
  }, [])

  const signals = roads.map((road) => ({
    id: road.id,
    location: road.name,
    state: road.signal,
    duration: `${road.waitSeconds} sec`,
    mode: road.mode,
  }))

  const areaOptions = useMemo(
    () => [...new Set(roads.map((road) => road.area))].sort(),
    [roads],
  )

  const filteredRoads = useMemo(() => {
    const query = search.trim().toLowerCase()

    const matches = roads.filter((road) => {
      const matchesSearch =
        road.name.toLowerCase().includes(query) ||
        road.area.toLowerCase().includes(query)

      return (
        matchesSearch &&
        (filter === 'All' || road.level === filter) &&
        (areaFilter === 'All' || road.area === areaFilter) &&
        (signalFilter === 'All' || road.signal === signalFilter)
      )
    })

    if (!sortConfig) return matches

    const { key, direction } = sortConfig

    return [...matches].sort((a, b) => {
      const left = a[key]
      const right = b[key]

      const comparison =
        typeof left === 'number'
          ? left - right
          : String(left).localeCompare(String(right), undefined, {
              numeric: true,
              sensitivity: 'base',
            })

      return comparison * (direction === 'asc' ? 1 : -1)
    })
  }, [roads, search, filter, areaFilter, signalFilter, sortConfig])

  const totalVehicles = roads.reduce(
    (sum, road) => sum + road.vehicles,
    0,
  )

  const congestedRoads = roads.filter(
    (road) => road.level.toLowerCase() === 'heavy',
  ).length

  const averageSpeed = roads.length
    ? Math.round(
        roads.reduce((sum, road) => sum + road.speed, 0) / roads.length,
      )
    : 0

  const areaStats = [...roads.reduce((areas, road) => {
    areas.set(
      road.area,
      (areas.get(road.area) || 0) + road.vehicles,
    )
    return areas
  }, new Map())]
    .map(([area, vehicles]) => ({ area, vehicles }))
    .sort((a, b) => b.vehicles - a.vehicles)

  function showNotice(message) {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 3000)
  }

  async function refreshDashboard() {
    await loadIntersections(true)

    if (!apiError) {
      showNotice('Traffic data refreshed from the backend.')
    }
  }

  async function updateIncidentStatus(id, status) {
    try {
      const response = await fetch(`/api/incidents/${id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload.error || 'Could not update the incident.')
      }
      await loadIntersections()
      showNotice(`Incident marked ${status}.`)
    } catch (error) {
      showNotice(error.message || 'Could not update the incident.')
    }
  }

  async function toggleSignalMode(id) {
    try {
      const response = await fetch(`/api/intersections/${id}/optimize`, {
        method: 'POST',
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload.error || 'Could not change the signal mode.')
      }
      await loadIntersections()
      showNotice('Signal operating mode updated.')
    } catch (error) {
      showNotice(error.message || 'Could not change the signal mode.')
    }
  }

  function exportReport() {
    if (!roads.length) {
      showNotice('No traffic data available to export.')
      return
    }

    const csvRows = [
      [
        'Intersection',
        'Area',
        'Vehicles per hour',
        'Daily vehicles',
        'Average speed (km/h)',
        'Congestion',
        'Signal phase',
        'Signal mode',
        'Waiting time (seconds)',
      ],
      ...roads.map((road) => [
        road.name,
        road.area,
        road.vehicles,
        road.dailyVehicles,
        road.speed,
        road.level,
        road.signal,
        road.mode,
        road.waitSeconds,
      ]),
    ]

    const csv = csvRows
      .map((row) =>
        row.map((value) =>
          `"${String(value).replaceAll('"', '""')}"`,
        ).join(','),
      )
      .join('\n')

    const blob = new Blob([csv], {
      type: 'text/csv;charset=utf-8;',
    })

    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')

    link.href = url
    link.download = 'smart-city-traffic-report.csv'
    link.click()

    URL.revokeObjectURL(url)
    showNotice('Traffic report downloaded.')
  }

  function selectPage(page) {
    setActivePage(page)
    setMobileMenu(false)
  }

  function sortRoads(key) {
    setSortConfig((current) => ({
      key,
      direction:
        current?.key === key && current.direction === 'asc'
          ? 'desc'
          : 'asc',
    }))
  }

  function clearRoadFilters() {
    setSearch('')
    setFilter('All')
    setAreaFilter('All')
    setSignalFilter('All')
  }

  const roadTableProps = {
    roads: filteredRoads,
    totalRoads: roads.length,
    search,
    setSearch,
    filter,
    setFilter,
    areaFilter,
    setAreaFilter,
    areaOptions,
    signalFilter,
    setSignalFilter,
    sortConfig,
    onSort: sortRoads,
    onClearFilters: clearRoadFilters,
    loading,
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-icon" aria-hidden="true">⌁</div>
          <div className="brand-copy">
            <strong>TrafficFlow</strong>
            <span>SMART CITY SYSTEM</span>
          </div>

          <button
            className="close-menu"
            onClick={() => setMobileMenu(false)}
            aria-label="Close menu"
          >
            ×
          </button>
        </div>

        <div className="sidebar-label">WORKSPACE</div>

        <nav className="side-nav" aria-label="Main navigation">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${activePage === item.id ? 'nav-active' : ''}`}
              onClick={() => selectPage(item.id)}
            >
              <span className="nav-icon" aria-hidden="true">
                {item.icon}
              </span>

              {item.label}

              {item.id === 'traffic' && (
                <span className="nav-count">{roads.length}</span>
              )}
              {item.id === 'incidents' && (
                <span className="nav-count">
                  {incidents.filter((incident) => incident.status !== 'resolved').length}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="system-card">
            <div className="system-card-top">
              <span className="pulse-dot" />
              <strong>System status</strong>
            </div>

            <p>
              {apiError ? 'Connection issue' : 'Backend connected'}
            </p>

            <div className="status-track"><span /></div>

            <small>
              {dataMode === 'simulated'
                ? 'Simulated traffic data'
                : 'Backend traffic data'}
            </small>
          </div>

          <div className="profile">
            <div className="avatar">AD</div>
            <div className="profile-info">
              <strong>City Administrator</strong>
              <span>Traffic operations</span>
            </div>
            <span className="profile-dots" aria-hidden="true">•••</span>
          </div>
        </div>
      </aside>

      {mobileMenu && (
        <button
          className="menu-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileMenu(false)}
        />
      )}

      <main className="main-content">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="menu-toggle"
              onClick={() => setMobileMenu(true)}
              aria-label="Open navigation"
            >
              ☰
            </button>

            <div>
              <div className="breadcrumb">
                Workspace <span>/</span>{' '}
                {navItems.find((item) => item.id === activePage)?.label}
              </div>

              <h1>
                {activePage === 'overview'
                  ? 'Traffic overview'
                  : navItems.find((item) => item.id === activePage)?.label}
              </h1>
            </div>
          </div>

          <div className="topbar-actions">
            <div className="live-badge">
              <span />
              {dataMode === 'simulated' ? 'Simulated data' : 'Connected'}
            </div>

            <button
              className="icon-button"
              onClick={refreshDashboard}
              aria-label="Refresh dashboard"
              title="Refresh dashboard"
              disabled={loading}
            >
              ↻
            </button>

            <button
              className="primary-button export-button"
              onClick={exportReport}
            >
              <span aria-hidden="true">⇩</span> Export report
            </button>
          </div>
        </header>

        {notice && <div className="notice" role="status">{notice}</div>}

        {apiError && (
          <div className="notice" role="alert">
            {apiError}
          </div>
        )}

        {activePage === 'overview' && (
          <>
            <section className="welcome-row">
              <div>
                <p className="eyebrow">CITY TRAFFIC INTELLIGENCE</p>
                <h2>
                  Good day, Administrator <span aria-hidden="true">✦</span>
                </h2>
                <p className="muted">
                  Here’s what’s happening across the city’s roads.
                </p>
              </div>

              <div className="date-card">
                <span className="date-icon" aria-hidden="true">◷</span>
                <div>
                  <strong>
                    {lastUpdated
                      ? lastUpdated.toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })
                      : 'Waiting for data'}
                  </strong>

                  <span>
                    {lastUpdated
                      ? `Last updated ${lastUpdated.toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : 'Connecting to backend...'}
                  </span>
                </div>
              </div>
            </section>

            <section className="stats-grid" aria-label="Traffic statistics">
              <StatCard
                title="Vehicles per hour"
                value={totalVehicles.toLocaleString()}
                unit="vehicles"
                icon="▤"
                color="blue"
                note="Across monitored intersections"
              />

              <StatCard
                title="Monitored signals"
                value={signals.length}
                unit="signals"
                icon="◉"
                color="green"
                note="Connected intersections"
              />

              <StatCard
                title="Congested roads"
                value={congestedRoads}
                unit="roads"
                icon="⇄"
                color="orange"
                note="Require attention"
              />

              <StatCard
                title="Average speed"
                value={averageSpeed}
                unit="km/h"
                icon="↗"
                color="purple"
                note="Across monitored intersections"
              />
            </section>

            <section className="analytics-grid" aria-label="Traffic analytics">
              <div className="panel trend-panel">
                <div className="panel-heading">
                  <div>
                    <h3>Traffic volume trends</h3>
                    <p>
                      {trendSource === 'history' || trendSource === 'mixed'
                        ? 'Saved traffic history'
                        : 'Modeled capacity trend'}
                    </p>
                  </div>

                  {forecast && (
                    <span className="forecast-badge">
                      60m forecast: {forecast.predictedVolume}%
                    </span>
                  )}
                </div>

                <TrafficChart
                  series={{
                    labels: trend.map((point) => point.time),
                    values: trend.map((point) => point.volume),
                  }}
                  source={trendSource}
                />
              </div>

              <div className="panel area-panel">
                <div className="panel-heading">
                  <div>
                    <h3>Vehicles by area</h3>
                    <p>Current vehicles per hour</p>
                  </div>

                  <span className="chart-icon">⌖</span>
                </div>

                <div className="area-list">
                  {areaStats.map(({ area, vehicles }) => (
                    <div className="area-row" key={area}>
                      <div className="area-label">
                        <span>{area}</span>
                        <strong>{vehicles.toLocaleString()}</strong>
                      </div>

                      <div className="area-track">
                        <span
                          style={{
                            width: `${areaStats[0]?.vehicles
                              ? (vehicles / areaStats[0].vehicles) * 100
                              : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="area-total">
                  <span>Total vehicles per hour</span>
                  <strong>{totalVehicles.toLocaleString()}</strong>
                </div>
              </div>
            </section>

            <section className="content-grid">
              <div className="panel traffic-panel">
                <div className="panel-heading">
                  <div>
                    <h3>City traffic view</h3>
                    <p>Illustrative city scene with backend traffic metrics</p>
                  </div>

                  <div className="map-view-switch" role="group" aria-label="City map view">
                    <button
                      type="button"
                      className={mapView === '3d' ? 'view-active' : ''}
                      aria-pressed={mapView === '3d'}
                      onClick={() => setMapView('3d')}
                    >
                      3D view
                    </button>
                    <button
                      type="button"
                      className={mapView === '2d' ? 'view-active' : ''}
                      aria-pressed={mapView === '2d'}
                      onClick={() => setMapView('2d')}
                    >
                      2D map
                    </button>
                  </div>
                </div>

                {mapView === '3d' ? (
                  <div className="city-scene">
                    <svg
                      className="city-scene-art"
                      viewBox="0 0 800 340"
                      role="img"
                      aria-label={`Illustrative 3D city traffic view with ${roads.length} monitored intersections`}
                      preserveAspectRatio="xMidYMid slice"
                    >
                      <defs>
                        <linearGradient id="citySky" x1="0" x2="0" y1="0" y2="1">
                          <stop offset="0%" stopColor="#162d3e" />
                          <stop offset="100%" stopColor="#31565a" />
                        </linearGradient>
                        <linearGradient id="cityGround" x1="0" x2="1" y1="0" y2="1">
                          <stop offset="0%" stopColor="#47685b" />
                          <stop offset="100%" stopColor="#263f3e" />
                        </linearGradient>
                        <filter id="buildingShadow" x="-30%" y="-30%" width="160%" height="180%">
                          <feDropShadow dx="0" dy="6" stdDeviation="5" floodColor="#07131c" floodOpacity=".35" />
                        </filter>
                      </defs>
                      <rect width="800" height="340" fill="url(#citySky)" />
                      <circle cx="690" cy="58" r="25" fill="#f3c878" opacity=".8" />
                      <path d="M0 166 75 119l55 34 85-65 76 54 88-76 90 76 76-43 70 48 69-47 116 65v175H0Z" fill="#294549" />
                      <path d="M0 206 103 151l81 51 84-59 80 54 84-65 86 66 78-49 87 58 76-44 41 25v152H0Z" fill="#35534d" />
                      <polygon points="40,217 400,44 760,217 400,330" fill="url(#cityGround)" />
                      <path d="m49 224 350-168M101 250 451 82M158 277 508 109M218 305 568 136M273 324 624 157" stroke="#719080" strokeOpacity=".22" strokeWidth="1" />
                      <path d="m121 176 351 174M204 136l351 174M286 96l351 174M370 57l351 174" stroke="#719080" strokeOpacity=".22" strokeWidth="1" />
                      <path d="M118 192 400 56 684 193" fill="none" stroke="#202f36" strokeWidth="35" />
                      <path d="M84 235 400 83 718 237" fill="none" stroke="#202f36" strokeWidth="32" />
                      <path d="M190 290 400 188 613 291" fill="none" stroke="#202f36" strokeWidth="30" />
                      <path d="M118 192 400 56 684 193M84 235 400 83 718 237M190 290 400 188 613 291" fill="none" stroke="#b7c1ad" strokeOpacity=".7" strokeWidth="1.5" strokeDasharray="9 10" />
                      <g filter="url(#buildingShadow)">
                        <g>
                          <polygon points="176,147 209,130 243,147 209,164" fill="#c6b99b" />
                          <polygon points="176,147 209,164 209,204 176,187" fill="#7b776d" />
                          <polygon points="209,164 243,147 243,187 209,204" fill="#96917f" />
                          <polygon points="176,147 209,130 243,147 209,164" fill="#e2d4b2" />
                          <path d="M183 155v25m12-19v25m23-18v25m12-31v25" stroke="#efe2c4" strokeOpacity=".65" strokeWidth="3" />
                        </g>
                        <g>
                          <polygon points="286,116 321,98 354,115 320,133" fill="#a9b5b1" />
                          <polygon points="286,116 320,133 320,180 286,163" fill="#687f80" />
                          <polygon points="320,133 354,115 354,162 320,180" fill="#819493" />
                          <polygon points="286,116 321,98 354,115 320,133" fill="#d2ded7" />
                          <path d="M294 124v28m13-21v28m22-27v27m13-35v27" stroke="#d7e5df" strokeOpacity=".7" strokeWidth="3" />
                        </g>
                        <g>
                          <polygon points="430,106 470,86 510,106 470,126" fill="#b9ac91" />
                          <polygon points="430,106 470,126 470,174 430,154" fill="#716e64" />
                          <polygon points="470,126 510,106 510,154 470,174" fill="#918b78" />
                          <polygon points="430,106 470,86 510,106 470,126" fill="#ded0ae" />
                          <path d="M438 115v28m15-21v28m30-30v29m17-38v28" stroke="#eee0bf" strokeOpacity=".65" strokeWidth="3" />
                        </g>
                        <g>
                          <polygon points="558,168 592,151 628,169 594,187" fill="#aebdb0" />
                          <polygon points="558,168 594,187 594,222 558,204" fill="#627c70" />
                          <polygon points="594,187 628,169 628,204 594,222" fill="#819587" />
                          <polygon points="558,168 592,151 628,169 594,187" fill="#d2dfd0" />
                          <path d="M566 177v20m15-13v21m29-34v20m10-15v18" stroke="#dce8d9" strokeOpacity=".65" strokeWidth="3" />
                        </g>
                        <g>
                          <polygon points="270,226 299,211 330,227 300,243" fill="#b9b08f" />
                          <polygon points="270,226 300,243 300,273 270,256" fill="#766f5f" />
                          <polygon points="300,243 330,227 330,257 300,273" fill="#99917b" />
                          <polygon points="270,226 299,211 330,227 300,243" fill="#ddd1ad" />
                        </g>
                        <g>
                          <polygon points="472,228 505,211 537,227 504,244" fill="#aeb8a4" />
                          <polygon points="472,228 504,244 504,274 472,257" fill="#64776b" />
                          <polygon points="504,244 537,227 537,257 504,274" fill="#819083" />
                          <polygon points="472,228 505,211 537,227 504,244" fill="#d2dcc8" />
                        </g>
                      </g>
                      {roads.slice(0, 4).map((road, index) => {
                        const points = [
                          [400, 86],
                          [282, 169],
                          [510, 192],
                          [400, 250],
                        ]
                        const [x, y] = points[index]
                        const level = String(road.level).toLowerCase()
                        const color = level === 'heavy'
                          ? '#f27569'
                          : level === 'moderate'
                            ? '#f2bb59'
                            : '#62d8aa'

                        return (
                          <g key={road.id} transform={`translate(${x} ${y})`}>
                            <circle r="13" fill={color} opacity=".2" />
                            <circle r="6" fill={color} stroke="#f6f7ed" strokeWidth="2" />
                            <rect x="-45" y="12" width="90" height="19" rx="9.5" fill="#10242a" fillOpacity=".86" />
                            <text x="0" y="25" fill="#f5f7ef" fontSize="9" fontWeight="700" textAnchor="middle">
                              {road.area}
                            </text>
                          </g>
                        )
                      })}
                      <g transform="translate(331 147) rotate(-26)">
                        <rect width="20" height="9" rx="3" fill="#f4c15e" />
                        <rect x="4" y="2" width="8" height="3" rx="1" fill="#fff1c8" />
                      </g>
                      <g transform="translate(553 230) rotate(28)">
                        <rect width="19" height="9" rx="3" fill="#7fb8f1" />
                        <rect x="4" y="2" width="8" height="3" rx="1" fill="#dceeff" />
                      </g>
                      <g transform="translate(348 260) rotate(-26)">
                        <rect width="17" height="8" rx="3" fill="#f28a78" />
                      </g>
                    </svg>
                    <div className="city-scene-badge">
                      <span className="pulse-dot" />
                      3D city schematic
                    </div>
                    <div className="city-scene-total">
                      <span>Vehicles / hour</span>
                      <strong>{totalVehicles.toLocaleString()}</strong>
                      <small>{roads.length} monitored intersections</small>
                    </div>
                    <div className="city-scene-note">
                      Illustrative layout · live traffic metrics
                    </div>
                  </div>
                ) : (
                  <div
                    className="traffic-map"
                    role="img"
                    aria-label="Illustrative 2D map of traffic congestion"
                  >
                    <div className="map-grid" />
                    <div className="map-road road-one"><span /></div>
                    <div className="map-road road-two"><span /></div>
                    <div className="map-road road-three"><span /></div>
                    <div className="map-road road-four"><span /></div>
                    <div className="map-road road-five"><span /></div>
                    <div className="map-label label-bole">BOLE</div>
                    <div className="map-label label-meskel">MESKEL SQ.</div>
                    <div className="map-label label-mexico">MEXICO SQ.</div>
                    <div className="map-label label-cmc">CMC</div>
                    <div className="map-pin pin-one heavy-pin"><span>!</span></div>
                    <div className="map-pin pin-two moderate-pin"><span>!</span></div>
                    <div className="map-pin pin-three clear-pin"><span>✓</span></div>
                    <div className="map-pin pin-four heavy-pin"><span>!</span></div>

                    <div className="map-caption">
                      <span className="pulse-dot" />
                      Illustrative 2D traffic map
                    </div>
                  </div>
                )}

                <div className="map-legend">
                  <span><i className="legend-dot clear-dot" /> Clear</span>
                  <span><i className="legend-dot moderate-dot" /> Moderate</span>
                  <span><i className="legend-dot heavy-dot" /> Heavy congestion</span>
                </div>
              </div>

              <div className="panel signals-panel">
                <div className="panel-heading">
                  <div>
                    <h3>Signal monitoring</h3>
                    <p>Backend intersection status</p>
                  </div>

                  <button
                    className="text-button"
                    onClick={() => selectPage('signals')}
                  >
                    View all →
                  </button>
                </div>

                <div className="signal-list">
                  {signals.slice(0, 4).map((signal) => (
                    <div className="signal-row" key={signal.id}>
                      <SignalLight state={signal.state} />

                      <div className="signal-info">
                        <strong>{signal.location}</strong>
                        <span>
                          Waiting time: {signal.duration}
                        </span>
                      </div>

                      <SignalBadge state={signal.state} />
                    </div>
                  ))}
                </div>

                <div className="panel-footer">
                  <span>
                    <span className="pulse-dot" />
                    Signal phases from backend data
                  </span>
                </div>
              </div>
            </section>

            {recommendations.length > 0 && (
              <section className="panel recommendations-panel" aria-label="Actionable recommendations">
                <div className="panel-heading">
                  <div>
                    <h3>Priority actions</h3>
                    <p>Ranked by incident severity and congestion</p>
                  </div>
                  <button
                    className="text-button"
                    onClick={() => selectPage('incidents')}
                  >
                    Open incident queue →
                  </button>
                </div>

                <div className="recommendation-list">
                  {recommendations.slice(0, 3).map((item) => (
                    <button
                      className="recommendation-row"
                      key={item.id}
                      onClick={() => item.kind === 'incident'
                        ? selectPage('incidents')
                        : selectPage('traffic')}
                    >
                      <span className={`priority-dot priority-${item.priority}`} />
                      <div>
                        <strong>{item.title}</strong>
                        <p>{item.reason}</p>
                      </div>
                      <span className="recommendation-action">{item.actionLabel} →</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <RoadTable
              {...roadTableProps}
              onViewAll={() => selectPage('traffic')}
            />
          </>
        )}

        {activePage === 'traffic' && (
          <section className="page-section">
            <div className="page-intro">
              <div>
                <h2>Traffic monitoring</h2>
                <p>
                  Monitor intersection traffic conditions from the backend.
                </p>
              </div>

              <span className="small-tag">
                {roads.length} INTERSECTIONS
              </span>
            </div>

            <RoadTable {...roadTableProps} />
          </section>
        )}

        {activePage === 'signals' && (
          <section className="page-section">
            <div className="page-intro">
              <div>
                <h2>Traffic signals</h2>
                <p>
                  Inspect current signal phases and operating modes.
                </p>
              </div>

              <span className="small-tag">
                {signals.length} INTERSECTIONS
              </span>
            </div>

            <div className="signal-cards">
              {signals.map((signal) => (
                <div className="panel signal-card" key={signal.id}>
                  <div className="signal-card-heading">
                    <span className="signal-card-icon">◉</span>
                    <SignalBadge state={signal.state} />
                  </div>

                  <h3>{signal.location}</h3>

                  <p>Waiting time: {signal.duration}</p>

                  <div className="signal-card-light">
                    <SignalLight state={signal.state} />
                    <span>
                      Signal mode: {signal.mode}
                    </span>
                  </div>

                  <span className="small-tag">
                    {signal.mode.toUpperCase()} MODE
                  </span>
                  <button
                    className="secondary-button signal-mode-button"
                    onClick={() => toggleSignalMode(signal.id)}
                  >
                    Switch to {signal.mode === 'adaptive' ? 'fixed' : 'adaptive'}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {activePage === 'incidents' && (
          <section className="page-section">
            <div className="page-intro">
              <div>
                <h2>Incident operations</h2>
                <p>Coordinate, investigate, and resolve active road events.</p>
              </div>
              <span className="small-tag">
                {incidents.filter((incident) => incident.status !== 'resolved').length} ACTIVE
              </span>
            </div>

            <div className="incident-list">
              {incidents.map((incident) => (
                <article className="panel incident-card" key={incident.id}>
                  <div className="incident-heading">
                    <div>
                      <span className={`severity-badge severity-${incident.severity}`}>
                        {incident.severity}
                      </span>
                      <h3>{incident.type}</h3>
                    </div>
                    <span className={`incident-status status-${incident.status}`}>
                      {incident.status}
                    </span>
                  </div>

                  <p className="incident-location">{incident.location}</p>
                  {incident.description && (
                    <p className="incident-description">{incident.description}</p>
                  )}

                  <div className="incident-actions">
                    {incident.status === 'open' && (
                      <button
                        className="secondary-button"
                        onClick={() => updateIncidentStatus(incident.id, 'investigating')}
                      >
                        Start investigation
                      </button>
                    )}
                    {incident.status !== 'resolved' && (
                      <button
                        className="primary-button"
                        onClick={() => updateIncidentStatus(incident.id, 'resolved')}
                      >
                        Mark resolved
                      </button>
                    )}
                  </div>
                </article>
              ))}

              {incidents.length === 0 && (
                <div className="panel empty-state">No incidents have been reported.</div>
              )}
            </div>
          </section>
        )}

        {activePage === 'reports' && (
          <section className="page-section">
            <div className="page-intro">
              <div>
                <h2>Traffic reports</h2>
                <p>
                  Export the current intersection data from the backend.
                </p>
              </div>
            </div>

            <div className="panel report-panel">
              <div className="report-icon">▤</div>

              <h3>Road traffic summary</h3>

              <p>
                Includes intersection name, area, hourly vehicle count,
                daily vehicle count, average speed, congestion,
                signal phase, operating mode, and waiting time.
              </p>

              <div className="report-summary">
                <span>
                  Intersections
                  <strong>{roads.length}</strong>
                </span>

                <span>
                  Vehicles per hour
                  <strong>{totalVehicles.toLocaleString()}</strong>
                </span>

                <span>
                  Heavy congestion
                  <strong>{congestedRoads}</strong>
                </span>
              </div>

              <button
                className="primary-button"
                onClick={exportReport}
              >
                ⇩ Download CSV report
              </button>
            </div>
          </section>
        )}

        <footer className="footer">
          <span>
            TrafficFlow <span className="footer-dot">●</span>
            Smart City Traffic System
          </span>

          <span>
            Backend connected · {dataMode} data
          </span>
        </footer>
      </main>
    </div>
  )
}

function SignalLight({ state }) {
  const normalized = String(state).toLowerCase()

  return (
    <div
      className={`traffic-light light-${normalized}`}
      aria-label={`Signal ${state}`}
    >
      <i /><i /><i />
    </div>
  )
}

function SignalBadge({ state }) {
  const normalized = String(state).toLowerCase()
  const supported = ['green', 'red', 'yellow'].includes(normalized)

  return (
    <span
      className={`state-badge ${
        supported ? `state-${normalized}` : ''
      }`}
    >
      {state}
    </span>
  )
}

function StatCard({ title, value, unit, icon, color, note }) {
  return (
    <article className="stat-card">
      <div className="stat-top">
        <span className={`stat-icon ${color}`}>{icon}</span>
        <span className="stat-menu" aria-hidden="true">•••</span>
      </div>

      <p className="stat-title">{title}</p>

      <div className="stat-value">
        {value}<span>{unit}</span>
      </div>

      <div className="stat-note">
        <span className={`note-mark ${color}`}>↗</span>
        {note}
      </div>
    </article>
  )
}

function TrafficChart({ series, source }) {
  if (!series.values.length) {
    return (
      <div className="chart-wrap chart-empty">
        <strong>No trend data available</strong>
      </div>
    )
  }

  const points = series.values
    .map((value, index) => {
      const x = 26 + (index * 588) / (series.values.length - 1)
      const y = 176 - value * 1.48
      return `${x},${y}`
    })
    .join(' ')

  const areaPoints = `26,190 ${points} 614,190`

  return (
    <div className="chart-wrap">
      <div className="chart-summary">
        <strong>Vehicle activity</strong>
        <span><i /> {source === 'modeled' ? 'Modeled index' : 'Capacity index'}</span>
      </div>

      <svg
        className="traffic-chart"
        viewBox="0 0 640 220"
        role="img"
        aria-label={`Vehicle activity trend for ${series.labels.join(', ')}`}
      >
        <defs>
          <linearGradient
            id="chartFill"
            x1="0"
            x2="0"
            y1="0"
            y2="1"
          >
            <stop offset="0%" stopColor="#4279ee" stopOpacity=".2" />
            <stop offset="100%" stopColor="#4279ee" stopOpacity="0" />
          </linearGradient>
        </defs>

        {[30, 75, 120, 165].map((y) => (
          <line
            key={y}
            x1="26"
            x2="614"
            y1={y}
            y2={y}
            className="chart-gridline"
          />
        ))}

        <polygon points={areaPoints} fill="url(#chartFill)" />
        <polyline points={points} className="chart-line" />

        {series.values.map((value, index) => {
          const x = 26 + (index * 588) / (series.values.length - 1)
          const y = 176 - value * 1.48

          return (
            <circle
              key={series.labels[index]}
              cx={x}
              cy={y}
              r="4"
              className="chart-point"
            />
          )
        })}
      </svg>

      <div className="chart-labels">
        {series.labels.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </div>
  )
}

function RoadTable({
  roads,
  totalRoads,
  search,
  setSearch,
  filter,
  setFilter,
  areaFilter,
  setAreaFilter,
  areaOptions,
  signalFilter,
  setSignalFilter,
  sortConfig,
  onSort,
  onClearFilters,
  onViewAll,
  loading,
}) {
  const hasFilters =
    search.trim() !== '' ||
    filter !== 'All' ||
    areaFilter !== 'All' ||
    signalFilter !== 'All'

  function renderSortHeading(label, key) {
    const direction =
      sortConfig?.key === key ? sortConfig.direction : null

    const indicator =
      direction === 'asc'
        ? '▲'
        : direction === 'desc'
          ? '▼'
          : '↕'

    const accessibleDirection =
      direction === 'asc'
        ? 'ascending'
        : direction === 'desc'
          ? 'descending'
          : 'unsorted'

    return (
      <th
        aria-sort={
          direction === 'asc'
            ? 'ascending'
            : direction === 'desc'
              ? 'descending'
              : 'none'
        }
      >
        <button
          className="sort-button"
          type="button"
          onClick={() => onSort(key)}
          aria-label={`Sort by ${label.toLowerCase()} (${accessibleDirection})`}
        >
          {label}<span aria-hidden="true">{indicator}</span>
        </button>
      </th>
    )
  }

  return (
    <section className="panel roads-panel">
      <div className="panel-heading roads-heading">
        <div>
          <h3>Road traffic status</h3>
          <p>Vehicle activity and congestion by intersection</p>
        </div>

        {onViewAll && (
          <button className="text-button" onClick={onViewAll}>
            View all roads →
          </button>
        )}
      </div>

      <div className="table-tools">
        <label className="search-box">
          <span aria-hidden="true">⌕</span>

          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search roads or areas..."
            aria-label="Search roads or areas"
          />
        </label>

        <div className="filter-controls">
          <label className="filter-box">
            <span>Congestion</span>

            <select
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              aria-label="Filter by congestion"
            >
              <option>All</option>
              <option>Clear</option>
              <option>Moderate</option>
              <option>Heavy</option>
            </select>
          </label>

          <label className="filter-box">
            <span>Area</span>

            <select
              value={areaFilter}
              onChange={(event) => setAreaFilter(event.target.value)}
              aria-label="Filter by area"
            >
              <option>All</option>

              {areaOptions.map((area) => (
                <option key={area}>{area}</option>
              ))}
            </select>
          </label>

          <label className="filter-box">
            <span>Signal</span>

            <select
              value={signalFilter}
              onChange={(event) => setSignalFilter(event.target.value)}
              aria-label="Filter by signal phase"
            >
              <option>All</option>
              <option>Red</option>
              <option>Yellow</option>
              <option>Green</option>
            </select>
          </label>

          {hasFilters && (
            <button
              className="clear-filters"
              type="button"
              onClick={onClearFilters}
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {renderSortHeading('Road / area', 'name')}
              {renderSortHeading('Vehicles / hour', 'vehicles')}
              {renderSortHeading('Avg. speed', 'speed')}
              {renderSortHeading('Congestion', 'level')}
              {renderSortHeading('Signal phase', 'signal')}
            </tr>
          </thead>

          <tbody>
            {loading && roads.length === 0 && (
              <tr>
                <td colSpan="5" className="empty-state">
                  Connecting to traffic backend...
                </td>
              </tr>
            )}

            {roads.map((road) => (
              <tr key={road.id}>
                <td>
                  <strong>{road.name}</strong>
                  <span className="cell-subtitle">{road.area}</span>
                </td>

                <td>{road.vehicles.toLocaleString()}</td>

                <td>
                  {road.speed} <span className="cell-unit">km/h</span>
                </td>

                <td>
                  <span
                    className={`congestion-badge congestion-${road.level.toLowerCase()}`}
                  >
                    <i />{road.level}
                  </span>
                </td>

                <td>
                  <span
                    className={`signal-status ${
                      road.signal === 'Green'
                        ? 'signal-on'
                        : 'signal-maintenance'
                    }`}
                  >
                    <i />{road.signal}
                  </span>
                </td>
              </tr>
            ))}

            {!loading && roads.length === 0 && (
              <tr>
                <td colSpan="5" className="empty-state">
                  No intersection data is available.
                </td>
              </tr>
            )}

            {roads.length > 0 && filteredRoadsEmpty(roads, totalRoads) && null}
          </tbody>
        </table>
      </div>

      <div className="table-bottom">
        <span>
          Showing <strong>{roads.length}</strong> of{' '}
          <strong>{totalRoads}</strong> road segments
        </span>

        <span>Backend data</span>
      </div>
    </section>
  )
}

function filteredRoadsEmpty(roads, totalRoads) {
  return roads.length === 0 && totalRoads > 0
}

export default App
