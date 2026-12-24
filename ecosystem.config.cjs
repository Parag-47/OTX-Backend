module.exports = {
  apps: [
    {
      name: "api",
      script: "./src/server.js",
      cwd: __dirname, // so .env is found
      node_args: [`--env-file=${__dirname}/.env`],
      exec_mode: "cluster",
      instances: "max", // 2 on a t3.small
      max_memory_restart: "600M", // leaves room for Ubuntu and Nginx
      wait_ready: true,
      listen_timeout: 10000,
      kill_timeout: 5000,
      env: { NODE_ENV: "production" },
    },
  ],
};
