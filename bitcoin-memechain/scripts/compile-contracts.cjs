const fs = require('node:fs');
const path = require('node:path');
const solc = require('solc');

const root = path.resolve(__dirname, '..');

function compileContracts({ additionalSources = {}, writeArtifacts = true } = {}) {
  if (!solc.version().startsWith('0.8.24+')) throw new Error('Use the pinned solc 0.8.24 compiler');
  const sources = Object.fromEntries(fs.readdirSync(path.join(root, 'contracts'))
    .filter(file => file.endsWith('.sol'))
    .map(file => [`contracts/${file}`, { content: fs.readFileSync(path.join(root, 'contracts', file), 'utf8') }]));
  Object.assign(sources, additionalSources);
  const input = {
    language: 'Solidity', sources,
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'shanghai',
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } }
    }
  };
  const result = JSON.parse(solc.compile(JSON.stringify(input), {
    import: imported => {
      // Imports are resolved from this project's installed dependencies only.
      if (!imported.startsWith('@openzeppelin/contracts/')) return { error: `Unsupported import: ${imported}` };
      const resolved = path.resolve(root, 'node_modules', imported);
      const allowed = path.resolve(root, 'node_modules', '@openzeppelin', 'contracts') + path.sep;
      if (!resolved.startsWith(allowed)) return { error: 'Invalid import path' };
      try { return { contents: fs.readFileSync(resolved, 'utf8') }; }
      catch { return { error: `Missing dependency: ${imported}` }; }
    }
  }));
  const errors = (result.errors || []).filter(error => error.severity === 'error');
  if (errors.length) throw new Error(errors.map(error => error.formattedMessage).join('\n'));
  const artifacts = {};
  for (const [sourceName, contracts] of Object.entries(result.contracts || {})) {
    for (const [contractName, contract] of Object.entries(contracts)) {
      if (!contract.evm.bytecode.object) continue;
      const artifact = {
        contractName, sourceName, compiler: solc.version(),
        abi: contract.abi,
        bytecode: '0x' + contract.evm.bytecode.object,
        deployedBytecode: '0x' + contract.evm.deployedBytecode.object
      };
      artifacts[contractName] = artifact;
      if (writeArtifacts && sourceName.startsWith('contracts/')) {
        const directory = path.join(root, 'artifacts', sourceName);
        fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(directory, `${contractName}.json`), JSON.stringify(artifact, null, 2) + '\n');
      }
    }
  }
  return artifacts;
}

if (require.main === module) {
  const artifacts = compileContracts();
  console.log(`Compiled ${Object.keys(artifacts).length} deployable contracts with ${solc.version()}`);
}

module.exports = { compileContracts };
