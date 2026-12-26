
# KRiKBUZZ Live – System Architecture

## 1. Project Overview

KRiKBUZZ Live is a full-stack cricket web application that provides a simulated live cricket experience. Users can view match updates, check scorecards, submit predictions, view the leaderboard, chat with other fans, and ask questions using an AI assistant.

## 2. Technology Stack

- Frontend: React.js, Vite, JavaScript, CSS
- Backend: Node.js, Express.js
- Database: SQLite
- Real-time communication: WebSocket
- AI integration: Google Gemini API
- Frontend deployment: Vercel
- Backend deployment: Render

## 3. System Architecture

```text
           Users
             |
             v
      React Frontend
        (Vite + CSS)
             |
       HTTP / WebSocket
             |
             v
      Node.js + Express
             |
     +-------+--------+
     |       |        |
     v       v        v
   SQLite  WebSocket Gemini API
  Database  Updates   AI Assistant
     |
     v
 Users, Matches,
 Predictions, Chat
 and Match History
```

## 4. Main Application Modules

### Frontend
- Displays the application interface.
- Shows match information and scorecards.
- Allows users to submit predictions.
- Displays the leaderboard and chat.
- Provides the AI assistant interface.

### Backend
- Handles API requests from the frontend.
- Manages application data.
- Processes predictions and leaderboard information.
- Provides match updates through WebSocket.
- Connects to the Gemini API for AI responses.

### Database
SQLite stores application information, including user details, match information, predictions, chat messages, and match history.

### AI Assistant
Google Gemini API is used to answer cricket-related questions using match information provided by the application.

### Real-time Updates
WebSocket is used to send match and chat updates between the backend and frontend.

## 5. Data Flow

1. Users interact with the React frontend.
2. The frontend sends requests to the Express backend.
3. The backend processes requests and communicates with SQLite.
4. Match updates are shared with the frontend through WebSocket.
5. AI questions are processed through the Gemini API.
6. The frontend displays the returned information.

## 6. Design Decisions and Trade-offs

- React and Vite provide a simple frontend development setup.
- Express.js handles backend routes and application logic.
- SQLite provides lightweight database storage.
- WebSocket supports real-time communication.
- Google Gemini provides AI-powered cricket assistance.
- Simulated match data is used for the demo instead of an official live cricket data feed.

## 7. Deployment

- Frontend: Vercel
- Backend: Render
- Database: SQLite

## 8. Future Improvements

- Integrate an official cricket live-data provider.
- Improve real-time reconnection and recovery.
- Add more match statistics and analytics.
- Enhance AI assistant capabilities.
- Improve authentication and application security.
```
