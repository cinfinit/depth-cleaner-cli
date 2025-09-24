#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const readline = require('readline');

function parseTargets(args) {
  // Example args: ['node_modules', 'node_modules-1', 'temp-2', 'file.txt']
  // Output: [{ name: 'node_modules', maxDepth: null }, { name: 'node_modules', maxDepth: 1 }, ...]
  return args.map(arg => {
    const match = arg.match(/^(.+?)(-(\d+))?$/);
    if (!match) return null;
    const name = match[1];
    const maxDepth = match[3] ? parseInt(match[3], 10) : null;
    return { name, maxDepth };
  }).filter(Boolean);
}

async function findMatches(dir, targets, currentDepth = 0, maxSearchDepth = Infinity) {
  if (currentDepth > maxSearchDepth) return [];

  let results = [];

  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    // Handle permission errors or other FS errors gracefully
    console.error(`Warning: Cannot read directory ${dir}: ${err.message}`);
    return results;
  }

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    for (const target of targets) {
      if (entry.name === target.name) {
        if (target.maxDepth === null || currentDepth <= target.maxDepth) {
          results.push({ path: fullPath, isDirectory: entry.isDirectory() });
        }
      }
    }

    const isTargetDir = targets.some(t => t.name === entry.name && entry.isDirectory());

    if (entry.isDirectory() && !isTargetDir) {
      const subMatches = await findMatches(fullPath, targets, currentDepth + 1, maxSearchDepth);
      results = results.concat(subMatches);
    }
  }

  return results;
}

function askQuestion(query) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise(resolve => rl.question(query, ans => {
    rl.close();
    resolve(ans);
  }));
}

async function rmDirRecursive(dir) {
  if (fs.rm) {
    await fs.promises.rm(dir, { recursive: true, force: true });
  } else {
    const { execSync } = require('child_process');
    execSync(`rm -rf "${dir}"`);
  }
}

async function rmFile(file) {
  await fs.promises.unlink(file);
}

function printUsage() {
  console.log(`
Usage: cleaner.js [options] <name[-depth]> [<name[-depth]> ...]

Options:
  --dry-run    Show what would be deleted without deleting anything
  --help       Show this help message and exit

Arguments:
  name[-depth] Name of file or folder to delete, optionally suffixed with '-' and a depth number.
              For example:
                node_modules       - delete all 'node_modules' folders recursively
                node_modules-1     - delete 'node_modules' folders only up to depth 1
                temp-2             - delete 'temp' folders only up to depth 2
                file.txt           - delete all 'file.txt' files recursively

Examples:
  cleaner.js node_modules logs file.txt
  cleaner.js node_modules-1 temp-2 --dry-run
`);
}

(async () => {
  const rawArgs = process.argv.slice(2);

  if (rawArgs.length === 0 || rawArgs.includes('--help')) {
    printUsage();
    process.exit(0);
  }

  const dryRun = rawArgs.includes('--dry-run');

  const filteredArgs = rawArgs.filter(arg => arg !== '--dry-run');

  if (filteredArgs.length === 0) {
    console.error('Error: No target names specified.');
    printUsage();
    process.exit(1);
  }

  const targets = parseTargets(filteredArgs);

  // Validate targets
  for (const t of targets) {
    if (!t.name || (t.maxDepth !== null && isNaN(t.maxDepth))) {
      console.error(`Invalid target specification: ${t.name}${t.maxDepth !== null ? '-' + t.maxDepth : ''}`);
      process.exit(1);
    }
  }

  const maxSearchDepth = targets.some(t => t.maxDepth === null)
    ? Infinity
    : Math.max(...targets.map(t => t.maxDepth));

  const startDir = process.cwd();

  console.log(`Searching for specified files/folders under ${startDir}...\n`);

  try {
    const matches = await findMatches(startDir, targets, 0, maxSearchDepth);

    if (matches.length === 0) {
      console.log('No matching files or folders found.');
      return;
    }

    console.log('Found the following matches:\n');
    matches.forEach(m => console.log(m.path));
    console.log();

    if (dryRun) {
      console.log('Dry-run mode enabled. No files or folders will be deleted.');
      return;
    }

    const answer = await askQuestion('Delete all these files/folders? (y/N): ');

    if (answer.toLowerCase() === 'y' || answer.toLowerCase() === 'yes') {
      for (const m of matches) {
        try {
          if (m.isDirectory) {
            await rmDirRecursive(m.path);
            console.log(`Deleted directory: ${m.path}`);
          } else {
            await rmFile(m.path);
            console.log(`Deleted file: ${m.path}`);
          }
        } catch (err) {
          console.error(`Failed to delete ${m.path}: ${err.message}`);
        }
      }
      console.log('\nDone!');
    } else {
      console.log('Aborted. No files or folders were deleted.');
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
  }
})();
