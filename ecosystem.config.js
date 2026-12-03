module.exports = {
  apps: [
    {
      name: 'constituency-manager',
      script: 'server.js',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '350M',
      env: {
        NODE_ENV: 'production',
        PORT: 3020
      }
    }
  ]
};
