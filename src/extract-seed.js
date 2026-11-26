const fs = require('fs');
const path = require('path');

function extractSeedFromHtml() {
  const htmlPath = path.join(__dirname, '..', 'Constituency Manager — Fatehabad.html');
  const seedDir = path.join(__dirname, '..', 'data', 'seed');
  fs.mkdirSync(seedDir, { recursive: true });

  const boothsPath = path.join(seedDir, 'booths.json');
  const workersPath = path.join(seedDir, 'workers.json');
  const votersPath = path.join(seedDir, 'voters.json');

  if (fs.existsSync(boothsPath) && fs.existsSync(workersPath) && fs.existsSync(votersPath)) {
    return {
      booths: JSON.parse(fs.readFileSync(boothsPath, 'utf8')),
      workers: JSON.parse(fs.readFileSync(workersPath, 'utf8')),
      voters: JSON.parse(fs.readFileSync(votersPath, 'utf8'))
    };
  }

  if (!fs.existsSync(htmlPath)) {
    return { booths: [], workers: [], voters: [] };
  }

  const html = fs.readFileSync(htmlPath, 'utf8');
  const extract = (id) => {
    const startTag = `<script id="${id}" type="application/json">`;
    const startIdx = html.indexOf(startTag);
    if (startIdx === -1) return [];
    const contentStart = startIdx + startTag.length;
    const endIdx = html.indexOf('</script>', contentStart);
    if (endIdx === -1) return [];
    return JSON.parse(html.slice(contentStart, endIdx));
  };

  const booths = extract('seed-booths');
  const workers = extract('seed-workers');
  const voters = extract('seed-voters');

  fs.writeFileSync(boothsPath, JSON.stringify(booths, null, 2));
  fs.writeFileSync(workersPath, JSON.stringify(workers, null, 2));
  fs.writeFileSync(votersPath, JSON.stringify(voters, null, 2));

  console.log(`Extracted seed data from HTML: ${booths.length} booths, ${workers.length} workers, ${voters.length} voters.`);
  return { booths, workers, voters };
}

if (require.main === module) {
  extractSeedFromHtml();
}

module.exports = { extractSeedFromHtml };
