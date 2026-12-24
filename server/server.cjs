
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const http = require('http');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { WebSocketServer } = require('ws');
const { DatabaseSync } = require('node:sqlite');

if (!process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is missing. Configure it in the hosting environment.');
}

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// =====================================
// ENVIRONMENT CONFIGURATION
// =====================================

const PORT = Number(process.env.PORT) || 5000;

const FRONTEND_URLS = (process.env.FRONTEND_URL || '')
  .split(',')
  .map(url => url.trim().replace(/\/$/, ''))
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    // Allow requests without an Origin header, such as local health checks.
    if (!origin) {
      return callback(null, true);
    }

    // Allow all origins during local development if FRONTEND_URL is not set.
    if (FRONTEND_URLS.length === 0) {
      return callback(null, true);
    }

    const normalizedOrigin = origin.replace(/\/$/, '');

    if (FRONTEND_URLS.includes(normalizedOrigin)) {
      return callback(null, true);
    }

    return callback(new Error('Origin not allowed by CORS.'));
  }
}));

app.use(express.json({ limit: '1mb' }));

// =====================================
// SQLITE DATABASE
// =====================================

// On Render, set DATABASE_PATH to /var/data/krikbuzz.db
// Locally, the existing project-root database is used.

const DATABASE_PATH = process.env.DATABASE_PATH
  ? path.resolve(process.env.DATABASE_PATH)
  : path.join(__dirname, '..', 'krikbuzz.db');

const db = new DatabaseSync(DATABASE_PATH);

console.log(`SQLite database location: ${DATABASE_PATH}`);

// =====================================
// GEMINI AND AUTH CONFIGURATION
// =====================================

const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.8-flash'
];

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = '7d';

// =====================================
// DATABASE TABLES
// =====================================

db.exec(`
  CREATE TABLE IF NOT EXISTS predictions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    team TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(match_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    username TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS matches (
    match_id TEXT PRIMARY KEY,
    team1 TEXT NOT NULL,
    team2 TEXT NOT NULL,
    runs INTEGER NOT NULL,
    wickets INTEGER NOT NULL,
    balls INTEGER NOT NULL,
    target INTEGER NOT NULL,
    status TEXT NOT NULL,
    winner TEXT,
    feed_json TEXT,
    completed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS match_balls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    ball_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(match_id, seq)
  );

  CREATE INDEX IF NOT EXISTS idx_match_balls_match_seq
  ON match_balls(match_id, seq);
`);

console.log('SQLite users, predictions, chat and match tables are ready.');

// =====================================
// AUTHENTICATION HELPERS
// =====================================

function createToken(user) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username
    },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
}

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      success: false,
      message: 'Please login to continue.'
    });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, JWT_SECRET);

    const user = db.prepare(`
      SELECT id, username, email
      FROM users
      WHERE id = ?
    `).get(decoded.id);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User account not found. Please login again.'
      });
    }

    req.user = user;
    next();

  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Session expired or invalid. Please login again.'
    });
  }
}

// =====================================
// SIGNUP
// =====================================

app.post('/api/auth/signup', async (req, res) => {
  try {
    const username = typeof req.body.username === 'string'
      ? req.body.username.trim()
      : '';

    const email = typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';

    const password = typeof req.body.password === 'string'
      ? req.body.password
      : '';

    if (!/^[a-zA-Z0-9_]{3,20}$/.test(username)) {
      return res.status(400).json({
        success: false,
        message: 'Username must be 3-20 characters and contain only letters, numbers or underscore.'
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid email address.'
      });
    }

    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({
        success: false,
        message: 'Password must contain 8-72 characters.'
      });
    }

    const existing = db.prepare(`
      SELECT id FROM users
      WHERE username = ? OR email = ?
    `).get(username, email);

    if (existing) {
      return res.status(409).json({
        success: false,
        message: 'Username or email is already registered.'
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const createdAt = new Date().toISOString();

    const result = db.prepare(`
      INSERT INTO users
      (username, email, password_hash, created_at)
      VALUES (?, ?, ?, ?)
    `).run(username, email, passwordHash, createdAt);

    const user = {
      id: Number(result.lastInsertRowid),
      username,
      email
    };

    const token = createToken(user);

    return res.status(201).json({
      success: true,
      message: 'Account created successfully!',
      token,
      user
    });

  } catch (error) {
    console.error('Signup error:', error);

    return res.status(500).json({
      success: false,
      message: 'Unable to create account right now.'
    });
  }
});

// =====================================
// LOGIN
// =====================================

app.post('/api/auth/login', async (req, res) => {
  try {
    const identifier = typeof req.body.identifier === 'string'
      ? req.body.identifier.trim()
      : typeof req.body.email === 'string'
        ? req.body.email.trim()
        : '';

    const password = typeof req.body.password === 'string'
      ? req.body.password
      : '';

    if (!identifier || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please enter your email/username and password.'
      });
    }

    const user = db.prepare(`
      SELECT id, username, email, password_hash
      FROM users
      WHERE email = ? COLLATE NOCASE
         OR username = ? COLLATE NOCASE
    `).get(identifier, identifier);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid username/email or password.'
      });
    }

    const passwordMatch = await bcrypt.compare(
      password,
      user.password_hash
    );

    if (!passwordMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid username/email or password.'
      });
    }

    const safeUser = {
      id: user.id,
      username: user.username,
      email: user.email
    };

    const token = createToken(safeUser);

    return res.json({
      success: true,
      message: 'Login successful!',
      token,
      user: safeUser
    });

  } catch (error) {
    console.error('Login error:', error);

    return res.status(500).json({
      success: false,
      message: 'Unable to login right now.'
    });
  }
});

// =====================================
// CURRENT LOGGED-IN USER
// =====================================

app.get('/api/auth/me', authenticateToken, (req, res) => {
  res.json({
    success: true,
    user: req.user
  });
});

// =====================================
// MATCH ID MANAGEMENT
// =====================================

function getLastMatchNumber() {
  const rows = db.prepare(`
    SELECT match_id FROM predictions
    UNION
    SELECT match_id FROM chat_messages
    UNION
    SELECT match_id FROM matches
    UNION
    SELECT match_id FROM match_balls
  `).all();

  let highest = 0;

  for (const row of rows) {
    if (row.match_id === 'demo') {
      highest = Math.max(highest, 1);
      continue;
    }

    const found = row.match_id.match(/^demo-(\d+)$/);

    if (found) {
      highest = Math.max(highest, Number(found[1]));
    }
  }

  return highest;
}

// =====================================
// MATCH SIMULATOR
// =====================================

const outcomes = [
  { runs: 1, wicket: false, text: 'Single run', description: 'Quick single taken by the batter.' },
  { runs: 0, wicket: false, text: 'Dot ball', description: 'Good delivery, no run scored.' },
  { runs: 4, wicket: false, text: 'FOUR!', description: 'Beautiful boundary through the field.' },
  { runs: 2, wicket: false, text: 'Two runs', description: 'Excellent running between the wickets.' },
  { runs: 1, wicket: false, text: 'Single run', description: 'The batter rotates the strike.' },
  { runs: 6, wicket: false, text: 'SIX!', description: 'Massive hit over the boundary!' },
  { runs: 0, wicket: true, text: 'WICKET!', description: 'The batter is dismissed!' },
  { runs: 0, wicket: false, text: 'Dot ball', description: 'Defended safely by the batter.' },
  { runs: 2, wicket: false, text: 'Two runs', description: 'They come back for the second run.' },
  { runs: 1, wicket: false, text: 'Single run', description: 'A quick run taken by the batter.' },
  { runs: 4, wicket: false, text: 'FOUR!', description: 'Cracked away for a boundary!' },
  { runs: 0, wicket: false, text: 'Dot ball', description: 'A tight delivery from the bowler.' }
];

let matchNumber = getLastMatchNumber() + 1;

function createMatch(id) {
  return {
    id,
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
  };
}

function getNewMatchId() {
  return matchNumber === 1
    ? 'demo'
    : `demo-${matchNumber}`;
}

let match = createMatch(getNewMatchId());

function getOver(ballCount) {
  const completedBalls = ballCount - 1;
  const overNumber = Math.floor(completedBalls / 6);
  const ballNumber = (completedBalls % 6) + 1;

  return `${overNumber}.${ballNumber}`;
}

// =====================================
// CHAT HELPERS
// =====================================

function getChatMessages(matchId) {
  return db.prepare(`
    SELECT
      id,
      match_id AS matchId,
      username,
      message,
      created_at AS createdAt
    FROM chat_messages
    WHERE match_id = ?
    ORDER BY id DESC
    LIMIT 100
  `).all(matchId).reverse();
}

// =====================================
// WEBSOCKET BROADCAST
// =====================================

function broadcast() {
  const data = JSON.stringify(match);

  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.matchId = match.id;
      client.send(data);
    }
  });
}

function broadcastBall(ball) {
  const data = JSON.stringify({
    ...match,
    type: 'ball',
    ball
  });

  wss.clients.forEach(client => {
    if (client.readyState === 1 && client.matchId === match.id) {
      client.send(data);
    }
  });
}

function broadcastChat(chatMessage) {
  const data = JSON.stringify({
    ...match,
    chatMessage
  });

  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.send(data);
    }
  });
}

// =====================================
// SAVE COMPLETED MATCH
// =====================================

function saveCompletedMatch() {
  db.prepare(`
    INSERT OR REPLACE INTO matches (
      match_id, team1, team2, runs, wickets,
      balls, target, status, winner, feed_json, completed_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    match.id,
    match.team1,
    match.team2,
    match.runs,
    match.wickets,
    match.balls,
    match.target,
    match.status,
    match.winner,
    JSON.stringify(match.feed),
    new Date().toISOString()
  );

  console.log(`Match ${match.id} saved permanently in SQLite.`);
}

// =====================================
// FINISH MATCH
// =====================================

function finishMatch(winner) {
  if (match.status === 'COMPLETED') return;

  match.status = 'COMPLETED';
  match.winner = winner;

  match.feed = [
    {
      value: 'ðŸ†',
      title: `${winner} won the match!`,
      description: `Match completed. Winner: ${winner}.`
    },
    ...match.feed
  ].slice(0, 10);

  saveCompletedMatch();

  console.log(`Match ${match.id} completed. Winner: ${winner}`);

  broadcast();

  setTimeout(() => {
    matchNumber++;
    match = createMatch(getNewMatchId());

    console.log(`New match started: ${match.id}`);
    broadcast();
  }, 60000);
}

// =====================================
// HOME / HEALTH CHECK
// =====================================

app.get('/', (req, res) => {
  res.json({
    message: 'KRiKBUZZ Backend is running!',
    status: 'success'
  });
});

app.get('/api/matches', (req, res) => {
  res.json({
    matches: [match]
  });
});
// =====================================
// CURRENT MATCH
// =====================================

app.get('/api/matches/:id/balls', (req, res) => {
  const matchId = req.params.id;
  const parsedSince = Number.parseInt(req.query.since, 10);
  const since = Number.isFinite(parsedSince) && parsedSince >= 0
    ? parsedSince
    : 0;

  const rows = db.prepare(`
    SELECT seq, ball_json AS ball
    FROM match_balls
    WHERE match_id = ? AND seq > ?
    ORDER BY seq ASC
  `).all(matchId, since);

  res.json({
    success: true,
    matchId,
    balls: rows.map(row => JSON.parse(row.ball))
  });
});

app.get('/api/match', (req, res) => {
  res.json(match);
});

app.get('/api/match/demo/balls', (req, res) => {
  res.json(match.feed);
});

// =====================================
// MATCH HISTORY
// =====================================

app.get('/api/matches/history', (req, res) => {
  const history = db.prepare(`
    SELECT
      match_id AS matchId,
      team1,
      team2,
      runs,
      wickets,
      balls,
      target,
      status,
      winner,
      completed_at AS completedAt
    FROM matches
    ORDER BY completed_at DESC
    LIMIT 50
  `).all();

  res.json({
    success: true,
    matches: history
  });
});

// =====================================
// GEMINI AI - ASK THE MATCH
// =====================================

app.post('/api/ask', async (req, res) => {
  try {
    const question = typeof req.body.question === 'string'
      ? req.body.question.trim()
      : '';

    if (!question) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a question.'
      });
    }

    if (question.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Question must be 500 characters or less.'
      });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        success: false,
        message: 'Gemini API key is missing. Configure it in the hosting environment.'
      });
    }

    const clientSnapshot = req.body.matchSnapshot;
    let snapshot = { ...match };

    if (
      clientSnapshot &&
      clientSnapshot.id === match.id &&
      Number.isFinite(Number(clientSnapshot.runs)) &&
      Number.isFinite(Number(clientSnapshot.wickets)) &&
      Number.isFinite(Number(clientSnapshot.balls)) &&
      Number.isFinite(Number(clientSnapshot.target))
    ) {
      snapshot = {
        ...match,
        runs: Number(clientSnapshot.runs),
        wickets: Number(clientSnapshot.wickets),
        balls: Number(clientSnapshot.balls),
        target: Number(clientSnapshot.target)
      };
    }

    const { GoogleGenAI } = await import('@google/genai');

    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY
    });

    const overs =
      `${Math.floor(snapshot.balls / 6)}.${snapshot.balls % 6}`;

    const ballsLeft = Math.max(0, 120 - snapshot.balls);
    const runsNeeded = Math.max(0, snapshot.target - snapshot.runs);

    const matchContext = `
      Match: India vs Australia
      Match ID: ${snapshot.id}
      Current score: ${snapshot.runs}/${snapshot.wickets}
      Overs: ${overs}
      Target: ${snapshot.target}
      Runs needed: ${runsNeeded}
      Balls remaining: ${ballsLeft}
      Match status: ${snapshot.status}
      Winner: ${snapshot.winner || 'Not decided'}

      Recent ball-by-ball events:
      ${snapshot.feed.map(ball =>
        `${ball.over}: ${ball.value} - ${ball.title}`
      ).join('\n')}
    `;

    const prompt = `
      You are KRiKBUZZ AI, a friendly cricket match assistant.

      Answer the user's cricket questions using the match information below.

      Rules:
      - Be friendly and concise.
      - Use simple English.
      - Use the supplied match score for current match questions.
      - Do not invent player names, statistics or events.
      - If information is unavailable, clearly say so.
      - Explain calculations when useful.
      - This is a simulated demo cricket match, not an actual live cricket match.

      CURRENT MATCH INFORMATION:
      ${matchContext}

      USER QUESTION:
      ${question}
    `;

    let answer = '';
    let lastError = null;
    let successfulModel = null;

    for (const modelName of GEMINI_MODELS) {
      try {
        console.log(`Trying Gemini model: ${modelName}`);

        const response = await ai.models.generateContent({
          model: modelName,
          contents: prompt
        });

        answer = response.text || '';

        if (!answer) {
          throw new Error('Gemini returned an empty response.');
        }

        successfulModel = modelName;
        break;

      } catch (error) {
        lastError = error;
        console.error(
          `Gemini model ${modelName} failed:`,
          error.message
        );
      }
    }

    if (!answer) {
      throw lastError || new Error('All Gemini models failed.');
    }

    console.log(`Gemini response successful: ${successfulModel}`);

    return res.json({
      success: true,
      answer,
      model: successfulModel,
      matchAtQuestion: {
        id: snapshot.id,
        runs: snapshot.runs,
        wickets: snapshot.wickets,
        balls: snapshot.balls,
        overs,
        target: snapshot.target,
        runsNeeded,
        ballsLeft
      }
    });

  } catch (error) {
    console.error('Gemini AI error:', error);

    return res.status(503).json({
      success: false,
      message: 'AI could not answer right now. Please try again.',
      error: error.message
    });
  }
});

// =====================================
// FAN CHAT - READ MESSAGES
// =====================================

app.get('/api/chat', (req, res) => {
  res.json({
    success: true,
    matchId: match.id,
    messages: getChatMessages(match.id)
  });
});

// =====================================
// FAN CHAT - AUTHENTICATED SEND
// =====================================

app.post('/api/chat', authenticateToken, (req, res) => {
  const username = req.user.username;

  const message = typeof req.body.message === 'string'
    ? req.body.message.trim()
    : '';

  if (!message) {
    return res.status(400).json({
      success: false,
      message: 'Please enter a message.'
    });
  }

  if (message.length > 300) {
    return res.status(400).json({
      success: false,
      message: 'Message must be 300 characters or less.'
    });
  }

  if (match.status !== 'LIVE') {
    return res.status(400).json({
      success: false,
      message: 'Chat is unavailable because the match has ended.'
    });
  }

  const createdAt = new Date().toISOString();

  const result = db.prepare(`
    INSERT INTO chat_messages
    (match_id, username, message, created_at)
    VALUES (?, ?, ?, ?)
  `).run(match.id, username, message, createdAt);

  const chatMessage = {
    id: Number(result.lastInsertRowid),
    matchId: match.id,
    username,
    message,
    createdAt
  };

  broadcastChat(chatMessage);

  res.status(201).json({
    success: true,
    message: 'Your message has been sent!',
    chatMessage
  });
});

// =====================================
// PREDICTIONS - AUTHENTICATED SUBMIT
// =====================================

app.post('/api/predictions', authenticateToken, (req, res) => {
  const { team } = req.body;
  const userId = `user-${req.user.id}`;

  if (!['India', 'Australia'].includes(team)) {
    return res.status(400).json({
      success: false,
      message: 'Please select India or Australia.'
    });
  }

  if (match.status !== 'LIVE') {
    return res.status(400).json({
      success: false,
      message: 'This match has already completed.'
    });
  }

  const existing = db.prepare(`
    SELECT team FROM predictions
    WHERE match_id = ? AND user_id = ?
  `).get(match.id, userId);

  if (existing) {
    return res.status(409).json({
      success: false,
      message: `You already predicted ${existing.team}.`
    });
  }

  db.prepare(`
    INSERT INTO predictions
    (match_id, user_id, team, created_at)
    VALUES (?, ?, ?, ?)
  `).run(
    match.id,
    userId,
    team,
    new Date().toISOString()
  );

  res.status(201).json({
    success: true,
    message: `Your prediction for ${team} has been saved!`,
    prediction: team
  });
});

// =====================================
// GET CURRENT USER PREDICTION
// =====================================

app.get('/api/predictions', authenticateToken, (req, res) => {
  const userId = `user-${req.user.id}`;

  const prediction = db.prepare(`
    SELECT team, created_at
    FROM predictions
    WHERE match_id = ? AND user_id = ?
  `).get(match.id, userId);

  res.json({
    success: true,
    prediction: prediction || null
  });
});

// =====================================
// LEADERBOARD HELPER
// =====================================

function buildLeaderboard(matchData) {
  const predictions = db.prepare(`
    SELECT
      p.user_id,
      p.team,
      p.created_at,
      u.username
    FROM predictions p
    LEFT JOIN users u
      ON p.user_id = 'user-' || u.id
    WHERE p.match_id = ?
    ORDER BY p.created_at ASC
  `).all(matchData.id);

  return predictions.map((item, index) => {
    const completed = matchData.status === 'COMPLETED';
    const won = completed && item.team === matchData.winner;

    let username = 'Guest';

    if (item.user_id !== 'guest') {
      username = item.username || 'User';
    }

    return {
      rank: index + 1,
      username,
      team: item.team,
      points: completed ? (won ? 10 : 0) : 0,
      status: !completed ? 'Pending' : (won ? 'Won' : 'Lost')
    };
  });
}

// =====================================
// LEADERBOARD
// =====================================

app.get('/api/leaderboard', (req, res) => {
  const currentPredictions = db.prepare(`
    SELECT COUNT(*) AS total
    FROM predictions
    WHERE match_id = ?
  `).get(match.id);

  let leaderboardMatch = match;

  if (currentPredictions.total === 0) {
    let previous = db.prepare(`
      SELECT
        m.match_id AS id,
        m.team1,
        m.team2,
        m.runs,
        m.wickets,
        m.balls,
        m.target,
        m.status,
        m.winner,
        m.feed_json
      FROM matches m
      WHERE EXISTS (
        SELECT 1
        FROM predictions p
        WHERE p.match_id = m.match_id
      )
      ORDER BY m.completed_at DESC
      LIMIT 1
    `).get();

    if (!previous && match.status === 'LIVE') {
      previous = db.prepare(`
        SELECT
          match_id AS id,
          team1,
          team2,
          runs,
          wickets,
          balls,
          target,
          status,
          winner,
          feed_json
        FROM matches
        ORDER BY completed_at DESC
        LIMIT 1
      `).get();
    }

    if (previous) {
      leaderboardMatch = {
        ...previous,
        feed: JSON.parse(previous.feed_json || '[]')
      };
    }
  }

  const results = buildLeaderboard(leaderboardMatch);

  res.json({
    success: true,
    matchId: leaderboardMatch.id,
    matchStatus: leaderboardMatch.status,
    winner: leaderboardMatch.winner,
    leaderboard: results
  });
});

// =====================================
// WEBSOCKET
// =====================================

wss.on('connection', (socket, request) => {
  const requestUrl = new URL(request.url, 'http://localhost');
  const requestedMatchId = requestUrl.searchParams.get('matchId');
  const parsedSince = Number.parseInt(
    requestUrl.searchParams.get('since') || '0',
    10
  );

  const since = Number.isFinite(parsedSince) && parsedSince >= 0
    ? parsedSince
    : 0;

  socket.matchId = requestedMatchId || match.id;

  socket.send(JSON.stringify({
    ...match,
    chatMessages: getChatMessages(match.id)
  }));

  const previousBalls = db.prepare(`
    SELECT ball_json AS ball
    FROM match_balls
    WHERE match_id = ? AND seq > ?
    ORDER BY seq ASC
  `).all(socket.matchId, since);

  previousBalls.forEach(row => {
    socket.send(JSON.stringify({
      ...match,
      type: 'ball',
      ball: JSON.parse(row.ball)
    }));
  });
});

// =====================================
// LIVE MATCH SIMULATOR
// =====================================

setInterval(() => {
  if (match.status !== 'LIVE') {
    return;
  }

  const result = outcomes[match.balls % outcomes.length];
  const nextBall = match.balls + 1;

  const ball = {
    seq: nextBall,
    value: result.wicket ? 'W' : String(result.runs),
    runs: result.runs,
    wicket: result.wicket,
    title: result.text,
    description: result.description,
    over: getOver(nextBall)
  };

  match.runs += result.runs;

  if (result.wicket) {
    match.wickets++;
  }

  match.balls = nextBall;

  db.prepare(`
    INSERT OR REPLACE INTO match_balls (
      match_id, seq, ball_json, created_at
    )
    VALUES (?, ?, ?, ?)
  `).run(
    match.id,
    ball.seq,
    JSON.stringify(ball),
    new Date().toISOString()
  );

  const currentOverStart =
    Math.floor((match.balls - 1) / 6) * 6;

  const ballsInCurrentOver =
    match.balls - currentOverStart;

  match.recent = [
    ball,
    ...match.recent
  ].slice(0, ballsInCurrentOver);

  match.feed = [
    ball,
    ...match.feed
  ].slice(0, 10);

  broadcastBall(ball);

  if (match.runs >= match.target) {
    broadcast();
    finishMatch('India');
    return;
  }

  if (match.wickets >= 10 || match.balls >= 120) {
    broadcast();
    finishMatch('Australia');
    return;
  }

  broadcast();

}, 3000);

// =====================================
// ERROR HANDLER
// =====================================

app.use((error, req, res, next) => {
  console.error('Server error:', error.message);

  if (res.headersSent) {
    return next(error);
  }

  res.status(500).json({
    success: false,
    message: 'An unexpected server error occurred.'
  });
});

// =====================================
// START SERVER
// =====================================

server.listen(PORT, '0.0.0.0', () => {
  console.log(`KRiKBUZZ backend running on port ${PORT}`);
  console.log('SQLite users, predictions, chat and match history are ready.');
  console.log(`Current match ID: ${match.id}`);
  console.log(`Gemini primary model: ${GEMINI_MODELS[0]}`);
  console.log(`Gemini fallback model: ${GEMINI_MODELS[1]}`);

  console.log(
    process.env.GEMINI_API_KEY
      ? 'Gemini API key detected.'
      : 'WARNING: Gemini API key is missing.'
  );

  console.log('JWT authentication is enabled.');
});

