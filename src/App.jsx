
import { useEffect, useState } from 'react'
import './App.css'

// Local development and production API support
const API = import.meta.env.VITE_API_URL || 'http://localhost:5000'

// Automatically use ws:// locally and wss:// in production
const WS_URL = API.replace(/^http/, 'ws')

function App() {
  const [activeTab, setActiveTab] = useState('Live')

  const [liveScore, setLiveScore] = useState({
    id: 'demo',
    team1: 'India',
    team2: 'Australia',
    runs: 0,
    wickets: 0,
    balls: 0,
    target: 201,
    status: 'LIVE',
    winner: null,
    recent: [],
    feed: []
  })

  const [connection, setConnection] = useState('Connecting...')
  const [ballHistory, setBallHistory] = useState([])
  const [prediction, setPrediction] = useState('')
  const [predictionMessage, setPredictionMessage] = useState('')
  const [predictionSaving, setPredictionSaving] = useState(false)

  const [leaderboard, setLeaderboard] = useState([])
  const [leaderboardLoading, setLeaderboardLoading] = useState(false)
  const [leaderboardError, setLeaderboardError] = useState('')
  const [leaderboardInfo, setLeaderboardInfo] = useState({
    matchStatus: 'LIVE',
    winner: null
  })

  const [chatMessages, setChatMessages] = useState([])
  const [chatInput, setChatInput] = useState('')
  const [chatLoading, setChatLoading] = useState(false)
  const [chatSending, setChatSending] = useState(false)
  const [chatError, setChatError] = useState('')

  const [aiQuestion, setAiQuestion] = useState('')
  const [aiAnswer, setAiAnswer] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiAskedScore, setAiAskedScore] = useState('')

  // Authentication
  const [authToken, setAuthToken] = useState(
    () => localStorage.getItem('krikbuzz_token') || ''
  )
  const [currentUser, setCurrentUser] = useState(null)
  const [authMode, setAuthMode] = useState('login')
  const [showAuth, setShowAuth] = useState(false)
  const [authUsername, setAuthUsername] = useState('')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authMessage, setAuthMessage] = useState('')

  const tabs = ['Live', 'Scorecard', 'Predictions', 'Leaderboard', 'Chat']

  const authHeaders = () => ({
    'Content-Type': 'application/json',
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
  })

  const updateMatch = (data) => {
    setLiveScore({
      id: data.id || 'demo',
      team1: data.team1 || 'India',
      team2: data.team2 || 'Australia',
      runs: data.runs ?? 0,
      wickets: data.wickets ?? 0,
      balls: data.balls ?? 0,
      target: data.target || 201,
      status: data.status || 'LIVE',
      winner: data.winner || null,
      recent: data.recent || [],
      feed: data.feed || []
    })
  }

  // Verify saved login session
  useEffect(() => {
    let active = true

    const verifySession = async () => {
      if (!authToken) {
        setCurrentUser(null)
        return
      }

      try {
        const response = await fetch(`${API}/api/auth/me`, {
          headers: { Authorization: `Bearer ${authToken}` }
        })

        const data = await response.json()

        if (!response.ok) {
          throw new Error(data.message || 'Session expired')
        }

        if (active) {
          setCurrentUser(data.user)
        }
      } catch {
        if (active) {
          localStorage.removeItem('krikbuzz_token')
          setAuthToken('')
          setCurrentUser(null)
          setAuthMessage('Your session expired. Please log in again.')
        }
      }
    }

    verifySession()

    return () => {
      active = false
    }
  }, [authToken])

  // Login and Signup
  const handleAuth = async (event) => {
    event.preventDefault()
    if (authLoading) return

    setAuthLoading(true)
    setAuthError('')
    setAuthMessage('')

    try {
      const isSignup = authMode === 'signup'

      const endpoint = isSignup
        ? '/api/auth/signup'
        : '/api/auth/login'

      const payload = isSignup
        ? {
            username: authUsername.trim(),
            email: authEmail.trim(),
            password: authPassword
          }
        : {
            identifier: authEmail.trim(),
            password: authPassword
          }

      const response = await fetch(`${API}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.message || 'Authentication failed')
      }

      if (!data.token || !data.user) {
        throw new Error('Invalid response from server. Please try again.')
      }

      localStorage.setItem('krikbuzz_token', data.token)
      setAuthToken(data.token)
      setCurrentUser(data.user)

      setAuthPassword('')
      setAuthEmail('')
      setAuthUsername('')
      setShowAuth(false)
      setAuthError('')
      setAuthMessage(
        isSignup ? 'Account created successfully!' : 'Login successful!'
      )
    } catch (error) {
      setAuthError(error.message)
    } finally {
      setAuthLoading(false)
    }
  }

  const handleLogout = () => {
    localStorage.removeItem('krikbuzz_token')
    setAuthToken('')
    setCurrentUser(null)
    setPrediction('')
    setPredictionMessage('')
    setShowAuth(false)
    setAuthMessage('You have logged out successfully.')
  }

  // Load match and connect WebSocket
  useEffect(() => {
    let isMounted = true
    let socket

    const loadMatch = async () => {
      try {
        const response = await fetch(`${API}/api/match`)
        if (!response.ok) throw new Error('Match API failed')

        const data = await response.json()

        if (isMounted) {
          updateMatch(data)
          setConnection('Connected')
        }
      } catch (error) {
        console.error('Match API error:', error)
        if (isMounted) setConnection('Disconnected')
      }
    }

    loadMatch()

    socket = new WebSocket(WS_URL)

    socket.onopen = () => {
      if (isMounted) setConnection('Connected')
    }

    socket.onmessage = (event) => {
      if (!isMounted) return

      try {
        const data = JSON.parse(event.data)
        updateMatch(data)

        if (data.chatMessages) {
          setChatMessages(data.chatMessages)
        }

        if (data.chatMessage) {
          setChatMessages(previous => {
            if (previous.some(message => message.id === data.chatMessage.id)) {
              return previous
            }
            return [...previous, data.chatMessage].slice(-100)
          })
        }

        setConnection('Connected')
      } catch (error) {
        console.error('Invalid WebSocket data:', error)
      }
    }

    socket.onerror = () => {
      if (isMounted) setConnection('Disconnected')
    }

    socket.onclose = () => {
      if (isMounted) setConnection('Disconnected')
    }

    return () => {
      isMounted = false
      if (socket) socket.close()
    }
  }, [])

  // Load and refresh complete ball history for the current match
  useEffect(() => {
    if (!liveScore.id) return

    let cancelled = false

    const loadBallHistory = async () => {
      try {
        const response = await fetch(
          `${API}/api/matches/${liveScore.id}/balls?since=0`
        )

        if (!response.ok) {
          throw new Error('Ball history API failed')
        }

        const data = await response.json()

        if (!cancelled) {
          setBallHistory(
            Array.isArray(data.balls) ? data.balls : []
          )
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Ball history error:', error)
        }
      }
    }

    // Load immediately
    loadBallHistory()

    // Refresh history every 3 seconds
    const intervalId = setInterval(loadBallHistory, 3000)

    return () => {
      cancelled = true
      clearInterval(intervalId)
    }
  }, [liveScore.id])

  // Load chat messages
  useEffect(() => {
    if (activeTab !== 'Chat') return

    let isMounted = true

    const loadChat = async () => {
      setChatLoading(true)
      setChatError('')

      try {
        const response = await fetch(`${API}/api/chat`)
        if (!response.ok) throw new Error('Could not load chat messages')

        const data = await response.json()

        if (isMounted) {
          setChatMessages(data.messages || [])
        }
      } catch (error) {
        if (isMounted) setChatError(error.message)
      } finally {
        if (isMounted) setChatLoading(false)
      }
    }

    loadChat()

    return () => {
      isMounted = false
    }
  }, [activeTab, liveScore.id])

  const handleChatSend = async (event) => {
    event.preventDefault()

    const message = chatInput.trim()
    if (!message || chatSending) return

    if (!authToken || !currentUser) {
      setChatError('Please log in to send messages.')
      setShowAuth(true)
      setAuthMode('login')
      return
    }

    setChatSending(true)
    setChatError('')

    try {
      const response = await fetch(`${API}/api/chat`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ message })
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.message || 'Message could not be sent')
      }

      if (data.chatMessage) {
        setChatMessages(previous => {
          if (previous.some(item => item.id === data.chatMessage.id)) {
            return previous
          }
          return [...previous, data.chatMessage].slice(-100)
        })
      }

      setChatInput('')
    } catch (error) {
      setChatError(error.message)
    } finally {
      setChatSending(false)
    }
  }

  // Load logged-in user's prediction
  useEffect(() => {
    let isMounted = true

    const loadPrediction = async () => {
      if (!authToken || !currentUser) {
        setPrediction('')
        setPredictionMessage('')
        return
      }

      try {
        const response = await fetch(`${API}/api/predictions`, {
          headers: { Authorization: `Bearer ${authToken}` }
        })

        const data = await response.json()

        if (!response.ok) {
          throw new Error(data.message || 'Could not load prediction')
        }

        if (isMounted) {
          if (data.prediction) {
            setPrediction(data.prediction.team)
            setPredictionMessage(
              `Your prediction: ${data.prediction.team} will win!`
            )
          } else {
            setPrediction('')
            setPredictionMessage('')
          }
        }
      } catch (error) {
        console.error('Prediction loading error:', error)
      }
    }

    loadPrediction()

    return () => {
      isMounted = false
    }
  }, [liveScore.id, authToken, currentUser])

  // Leaderboard
  useEffect(() => {
    if (activeTab !== 'Leaderboard') return

    let isMounted = true

    const loadLeaderboard = async () => {
      try {
        const response = await fetch(`${API}/api/leaderboard`)

        if (!response.ok) {
          throw new Error('Could not load leaderboard')
        }

        const data = await response.json()

        if (isMounted) {
          setLeaderboard(data.leaderboard || [])
          setLeaderboardInfo({
            matchStatus: data.matchStatus || 'LIVE',
            winner: data.winner || null
          })
          setLeaderboardError('')
        }
      } catch (error) {
        if (isMounted) setLeaderboardError(error.message)
      } finally {
        if (isMounted) setLeaderboardLoading(false)
      }
    }

    loadLeaderboard()

    const refreshInterval = setInterval(loadLeaderboard, 3000)

    return () => {
      isMounted = false
      clearInterval(refreshInterval)
    }
  }, [activeTab, liveScore.id])

  // Ask AI
  const handleAskAI = async (event) => {
    event.preventDefault()

    const question = aiQuestion.trim()
    if (!question || aiLoading) return

    const matchSnapshot = { ...liveScore }
    const askedOvers = `${Math.floor(matchSnapshot.balls / 6)}.${matchSnapshot.balls % 6}`
    const askedScore = `${matchSnapshot.runs}/${matchSnapshot.wickets} (${askedOvers} overs)`

    setAiLoading(true)
    setAiError('')
    setAiAnswer('')
    setAiAskedScore(askedScore)

    try {
      const response = await fetch(`${API}/api/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, matchSnapshot })
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.message || 'AI request failed')
      }

      setAiAnswer(data.answer || 'No answer received.')
      setAiQuestion('')
    } catch (error) {
      setAiError(error.message || 'Something went wrong. Please try again.')
    } finally {
      setAiLoading(false)
    }
  }

  const overs = `${Math.floor(liveScore.balls / 6)}.${liveScore.balls % 6}`

  const runRate = liveScore.balls > 0
    ? (liveScore.runs / (liveScore.balls / 6)).toFixed(2)
    : '0.00'

  const runsNeeded = Math.max(0, liveScore.target - liveScore.runs)
  const ballsLeft = Math.max(0, 120 - liveScore.balls)

  // Save prediction
  const handlePrediction = async (team) => {
    if (prediction || predictionSaving) return

    if (!authToken || !currentUser) {
      setPredictionMessage('Please log in to make a prediction.')
      setShowAuth(true)
      setAuthMode('login')
      return
    }

    setPredictionSaving(true)
    setPredictionMessage('Saving your prediction...')

    try {
      const response = await fetch(`${API}/api/predictions`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ team })
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.message || 'Could not save prediction')
      }

      setPrediction(team)
      setPredictionMessage(data.message || `Your prediction: ${team}`)
    } catch (error) {
      setPredictionMessage(`❌ ${error.message}`)
    } finally {
      setPredictionSaving(false)
    }
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          🏏 KRiK<span>BUZZ</span>
        </div>

        <div className="live-status">
          <i /> LIVE MATCH
        </div>

        {currentUser ? (
          <button className="profile" onClick={handleLogout}>
            👤 {currentUser.username} · Logout
          </button>
        ) : (
          <button
            className="profile"
            onClick={() => {
              setAuthMode('login')
              setAuthError('')
              setShowAuth(!showAuth)
            }}
          >
            👤 Login / Signup
          </button>
        )}
      </header>

      {showAuth && (
        <div style={{
          maxWidth: '440px',
          margin: '20px auto',
          padding: '24px',
          borderRadius: '14px',
          background: '#ffffff',
          color: '#172033',
          boxShadow: '0 5px 25px rgba(0,0,0,0.12)'
        }}>
          <h2>{authMode === 'login' ? 'Welcome Back!' : 'Create Account'}</h2>
          <p>
            {authMode === 'login'
              ? 'Login to join the KRiKBUZZ community.'
              : 'Sign up and start predicting match results.'}
          </p>

          <form onSubmit={handleAuth}>
            {authMode === 'signup' && (
              <input
                type="text"
                placeholder="Username (3–20 characters)"
                value={authUsername}
                onChange={event => setAuthUsername(event.target.value)}
                minLength={3}
                maxLength={20}
                required
                style={{ width: '100%', marginBottom: '10px', padding: '12px' }}
              />
            )}

            <input
              type="text"
              placeholder={authMode === 'login' ? 'Email or username' : 'Email address'}
              value={authEmail}
              onChange={event => setAuthEmail(event.target.value)}
              required
              style={{ width: '100%', marginBottom: '10px', padding: '12px' }}
            />

            <input
              type="password"
              placeholder="Password (minimum 8 characters)"
              value={authPassword}
              onChange={event => setAuthPassword(event.target.value)}
              minLength={8}
              maxLength={72}
              required
              style={{ width: '100%', marginBottom: '12px', padding: '12px' }}
            />

            {authError && (
              <p style={{ color: '#dc2626' }}>❌ {authError}</p>
            )}

            <button
              className="action-button"
              type="submit"
              disabled={authLoading}
              style={{ width: '100%' }}
            >
              {authLoading
                ? 'Please wait...'
                : authMode === 'login' ? 'Login' : 'Create Account'}
            </button>
          </form>

          <p style={{ marginTop: '14px' }}>
            {authMode === 'login'
              ? "Don't have an account? "
              : 'Already have an account? '}
            <button
              type="button"
              onClick={() => {
                setAuthMode(authMode === 'login' ? 'signup' : 'login')
                setAuthError('')
              }}
              style={{
                border: 'none',
                background: 'none',
                color: '#2563eb',
                cursor: 'pointer',
                fontWeight: 'bold'
              }}
            >
              {authMode === 'login' ? 'Sign up' : 'Login'}
            </button>
          </p>

          <button
            type="button"
            onClick={() => setShowAuth(false)}
            style={{
              border: 'none',
              background: 'none',
              cursor: 'pointer',
              color: '#64748b'
            }}
          >
            Close
          </button>
        </div>
      )}

      {authMessage && (
        <p style={{ textAlign: 'center', color: '#15803d' }}>
          {authMessage}
        </p>
      )}

      <main className="container">
        <div className="welcome">
          <div>
            <p className="eyebrow">YOUR LIVE CRICKET CENTRE</p>
            <h1>Every ball. Every moment.</h1>
            <p className="muted">Follow the action as it happens.</p>
          </div>

          <div className="live-pill">
            ● {liveScore.status === 'LIVE'
              ? 'MATCH IN PROGRESS'
              : 'MATCH COMPLETED'}
          </div>
        </div>

        <section className="match-card">
          <div className="match-heading">
            <span>🏆 DEMO SERIES · 1ST INNINGS</span>
            <span className="live-text">
              ● {connection === 'Connected'
                ? liveScore.status
                : connection.toUpperCase()}
            </span>
          </div>

          <div className="teams">
            <div className="team">
              <div className="team-icon">🇮🇳</div>
              <h2>IND</h2>
              <p>India</p>
            </div>

            <div className="score">
              <h2>
                {liveScore.runs}<span>/{liveScore.wickets}</span>
              </h2>
              <p>{overs} Overs</p>
              <small>CRR {runRate}</small>
            </div>

            <div className="team">
              <div className="team-icon">🇦🇺</div>
              <h2>AUS</h2>
              <p>Australia</p>
            </div>
          </div>

          <div className="match-footer">
            <span>
              {liveScore.status === 'COMPLETED'
                ? `${liveScore.winner} won the match!`
                : `India need ${runsNeeded} runs in ${ballsLeft} balls`}
            </span>
            <span>Target: {liveScore.target}</span>
          </div>
        </section>

        <nav className="tabs">
          {tabs.map(tab => (
            <button
              key={tab}
              className={activeTab === tab ? 'tab active' : 'tab'}
              onClick={() => setActiveTab(tab)}
            >
              {tab}
            </button>
          ))}
        </nav>

        <div className="content-grid">
          <section className="panel main-panel">
            <h2>
              {activeTab === 'Live' ? 'Ball by Ball' : activeTab}
            </h2>

            {activeTab === 'Live' && (
              <>
                <div className="current-over">
                  <div>
                    <small>CURRENT OVER</small>
                    <h3>{overs} Overs</h3>
                  </div>

                  <div className="balls">
                    {liveScore.recent
                      .slice(0, 6)
                      .reverse()
                      .map((ball, index) => (
                        <span key={`${ball.over}-${index}`}>
                          {ball.value}
                        </span>
                      ))}
                  </div>
                </div>

                {liveScore.feed.length > 0 ? (
                  liveScore.feed.map((ball, index) => (
                    <div
                      className="feed-item"
                      key={`${ball.over}-${index}`}
                    >
                      <b className={`run ${ball.value === '4' ? 'four' : ''} ${ball.value === '6' ? 'six' : ''}`}>
                        {ball.value}
                      </b>
                      <div>
                        <strong>{ball.title}</strong>
                        <p>{ball.description}</p>
                      </div>
                      <small>{ball.over}</small>
                    </div>
                  ))
                ) : (
                  <div className="simple-content">
                    Waiting for the first ball...
                  </div>
                )}
              </>
            )}

            {activeTab === 'Scorecard' && (
              <div className="simple-content">
                <h3>India Batting – Live Score</h3>
                <p>Total Runs: {liveScore.runs}</p>
                <p>Wickets: {liveScore.wickets}</p>
                <p>Overs: {overs}</p>
                <p>Run Rate: {runRate}</p>
                <p>Target: {liveScore.target}</p>
                <p>Balls Remaining: {ballsLeft}</p>
                <p>Runs Required: {runsNeeded}</p>
                <p>Match Status: {liveScore.status}</p>

                {liveScore.winner && (
                  <h3>🏆 Winner: {liveScore.winner}</h3>
                )}

                <hr />

                <h3>Complete Ball History</h3>
                <p>Match ID: {liveScore.id}</p>
                <p>Total Balls Recorded: {ballHistory.length}</p>

                {ballHistory.length > 0 ? (
                  ballHistory.map((ball, index) => (
                    <div
                      className="feed-item"
                      key={ball.seq ?? `${ball.over}-${index}`}
                    >
                      <b className={`run ${String(ball.value) === '4' ? 'four' : ''} ${String(ball.value) === '6' ? 'six' : ''}`}>
                        {ball.value}
                      </b>
                      <div>
                        <strong>{ball.title || `Ball ${index + 1}`}</strong>
                        <p>{ball.description || ''}</p>
                      </div>
                      <small>{ball.over}</small>
                    </div>
                  ))
                ) : (
                  <p>No ball history available yet. Waiting for ball records...</p>
                )}

                <small>Ball history automatically refreshes every 3 seconds.</small>
              </div>
            )}

            {activeTab === 'Predictions' && (
              <div className="simple-content">
                <h3>🏆 Who will win?</h3>
                <p>Choose your winning team!</p>

                {!currentUser && (
                  <p>Please login to submit your prediction.</p>
                )}

                <button
                  className="action-button"
                  disabled={!currentUser || Boolean(prediction) || predictionSaving || liveScore.status !== 'LIVE'}
                  onClick={() => handlePrediction('India')}
                >
                  India 🇮🇳
                </button>

                <button
                  className="action-button"
                  disabled={!currentUser || Boolean(prediction) || predictionSaving || liveScore.status !== 'LIVE'}
                  onClick={() => handlePrediction('Australia')}
                >
                  Australia 🇦🇺
                </button>

                {!currentUser && (
                  <button
                    className="action-button"
                    onClick={() => {
                      setAuthMode('login')
                      setShowAuth(true)
                    }}
                  >
                    Login to Predict
                  </button>
                )}

                {predictionMessage && (
                  <p className="prediction-message">{predictionMessage}</p>
                )}

                {prediction && (
                  <p>Your selected team: {prediction}</p>
                )}

                <p>
                  Current Match Score: {liveScore.runs}/{liveScore.wickets}
                </p>
              </div>
            )}

            {activeTab === 'Leaderboard' && (
              <div className="simple-content">
                <h3>🏆 Top Fans</h3>
                <p>Match Status: {leaderboardInfo.matchStatus}</p>

                {leaderboardInfo.winner && (
                  <h3>🏆 Winner: {leaderboardInfo.winner}</h3>
                )}

                {leaderboardLoading && <p>Loading leaderboard...</p>}
                {leaderboardError && <p>❌ {leaderboardError}</p>}

                {!leaderboardLoading && !leaderboardError && leaderboard.length === 0 && (
                  <p>No predictions yet. Be the first fan!</p>
                )}

                {!leaderboardLoading && !leaderboardError && leaderboard.map(player => (
                  <div className="feed-item" key={player.rank}>
                    <b>
                      {player.rank === 1 ? '🥇' :
                        player.rank === 2 ? '🥈' :
                          player.rank === 3 ? '🥉' :
                            `#${player.rank}`}
                    </b>
                    <div>
                      <strong>{player.username}</strong>
                      <p>Prediction: {player.team}</p>
                      <small>{player.status}</small>
                    </div>
                    <strong>{player.points} pts</strong>
                  </div>
                ))}

                <small>Automatically refreshed every 3 seconds.</small>
                <p>Live data from SQLite database.</p>
              </div>
            )}

            {activeTab === 'Chat' && (
              <div className="simple-content">
                <h3>💬 Fan Chat</h3>
                <p>Welcome to the match discussion!</p>

                <div className="chat-status">
                  {connection === 'Connected'
                    ? '🟢 Live connection'
                    : '🔴 Connection unavailable'}
                </div>

                <div className="chat-messages">
                  {chatLoading && <p>Loading messages...</p>}
                  {!chatLoading && chatMessages.length === 0 && (
                    <p>No messages yet. Start the conversation!</p>
                  )}

                  {chatMessages.map((item, index) => (
                    <div className="feed-item" key={item.id || index}>
                      <div>
                        <strong>{item.username || 'Guest'}</strong>
                        <p>{item.message}</p>
                        <small>
                          {item.createdAt ? new Date(item.createdAt).toLocaleString() : ''}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>

                {chatError && (
                  <p className="prediction-message">❌ {chatError}</p>
                )}

                {!currentUser && (
                  <p>Please login to send a chat message.</p>
                )}

                <form onSubmit={handleChatSend}>
                  <input
                    type="text"
                    placeholder="Type your message..."
                    value={chatInput}
                    onChange={(event) => setChatInput(event.target.value)}
                    maxLength={300}
                    disabled={!currentUser || chatSending}
                  />
                  <small>{chatInput.length}/300</small>
                  <button
                    className="action-button"
                    type="submit"
                    disabled={!currentUser || !chatInput.trim() || chatSending}
                  >
                    {chatSending ? 'Sending...' : 'Send'}
                  </button>
                </form>

                {!currentUser && (
                  <button
                    className="action-button"
                    onClick={() => {
                      setAuthMode('login')
                      setShowAuth(true)
                    }}
                  >
                    Login to Chat
                  </button>
                )}
              </div>
            )}
          </section>

          <aside className="panel side-panel">
            <h2>🤖 Ask the Match</h2>
            <p className="muted">Your AI cricket assistant</p>

            <div className="ai-message">
              Hello! I'm KRiKBUZZ AI. Ask me about the current match score, overs, target or match situation.
            </div>

            {aiAnswer && (
              <div className="ai-message">
                <strong>🤖 KRiKBUZZ AI</strong>
                <p>{aiAnswer}</p>
                {aiAskedScore && (
                  <small>Score when you asked: {aiAskedScore}</small>
                )}
              </div>
            )}

            {aiError && (
              <p className="prediction-message">❌ {aiError}</p>
            )}

            <form onSubmit={handleAskAI}>
              <input
                type="text"
                placeholder="Ask about this match..."
                value={aiQuestion}
                onChange={(event) => setAiQuestion(event.target.value)}
                maxLength={500}
                disabled={aiLoading}
              />
              <small>{aiQuestion.length}/500</small>
              <button
                className="ask-button"
                type="submit"
                disabled={!aiQuestion.trim() || aiLoading}
              >
                {aiLoading ? 'Thinking...' : 'Ask AI →'}
              </button>
            </form>

            <div className="match-info">
              <h3>Match Information</h3>
              <p>🏟️ Demo Cricket Stadium</p>
              <p>🌤️ Clear Weather</p>
              <p>⚡ Match ID: {liveScore.id}</p>
              <p>📊 Live Score: {liveScore.runs}/{liveScore.wickets}</p>
              <p>📌 Status: {liveScore.status}</p>
            </div>
          </aside>
        </div>
      </main>

      <footer>
        KRiKBUZZ LIVE · Made for cricket fans ❤️
      </footer>
    </div>
  )
}

export default App
