require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { initSchema } = require('./src/db');

const authRoutes = require('./src/routes/auth');
const masterAndAreaRoutes = require('./src/routes/master-and-area');
const usersAndRbacRoutes = require('./src/routes/users-and-rbac');
const peopleRoutes = require('./src/routes/people');
const votersAndCampaignRoutes = require('./src/routes/voters-and-campaign');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Static assets
app.use(express.static(path.join(__dirname, 'public')));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'MY INLD — Digital Organisation & Management System', version: '2.1.0' });
});

// Mount modular API routes
app.use('/api/auth', authRoutes);
app.use('/api', masterAndAreaRoutes);
app.use('/api', usersAndRbacRoutes);
app.use('/api', peopleRoutes);
app.use('/api', votersAndCampaignRoutes);

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initSchema()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`INLD One Portal running on http://localhost:${PORT}`);
    });
  })
  .catch(err => {
    console.error('Failed to initialize PostgreSQL schema:', err);
    process.exit(1);
  });
