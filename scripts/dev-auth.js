#!/usr/bin/env node
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

console.log('🚀 Démarrage conjoint de MS1 (Node/TS) et MS5 (Django)...');

const isWindows = process.platform === 'win32';
const npmCmd = isWindows ? 'npm.cmd' : 'npm';

const ms1 = spawn(npmCmd, ['run', 'dev', '--workspace=services/ms1-accounts'], {
  stdio: 'inherit',
  shell: isWindows,
});

const ms5Dir = path.join(__dirname, '..', 'services', 'ms5-notifications');
const venvPython = isWindows
  ? path.join(ms5Dir, '.venv', 'Scripts', 'python.exe')
  : path.join(ms5Dir, '.venv', 'bin', 'python');
const pythonCmd = fs.existsSync(venvPython) ? venvPython : (isWindows ? 'python' : 'python3');

const ms5 = spawn(pythonCmd, ['manage.py', 'runserver', '127.0.0.1:3005', '--noreload'], {
  cwd: ms5Dir,
  stdio: 'inherit',
});

function handleExit(signal) {
  console.log(`\n🛑 Arrêt des services MS1 et MS5 (${signal})...`);
  ms1.kill();
  ms5.kill();
  process.exit(0);
}

process.on('SIGINT', () => handleExit('SIGINT'));
process.on('SIGTERM', () => handleExit('SIGTERM'));

ms1.on('close', (code) => {
  console.log(`[MS1] Processus terminé avec le code ${code}`);
});

ms5.on('close', (code) => {
  console.log(`[MS5] Processus terminé avec le code ${code}`);
});
