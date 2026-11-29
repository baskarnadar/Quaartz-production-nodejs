// config/loadSecrets.js
//
// Loads secrets (SMTP password, MongoDB URI, ...) from AWS SSM Parameter Store
// into process.env BEFORE the rest of the app is loaded.
//
//   Parameter Store name           ->  process.env name
//   /sigma/prod/SMTP_PASSWORD      ->  SMTP_PASSWORD
//   /sigma/prod/MONGODB_URI        ->  MONGODB_URI
//
// Turned on by setting SSM_PARAMETER_PATH in .env (e.g. /sigma/prod/).
// If it is not set (local development) nothing is fetched and .env is used.
//
// On EC2 no keys are needed: the AWS SDK uses the server's IAM role.

const { SSMClient, GetParametersByPathCommand } = require('@aws-sdk/client-ssm');

async function loadSecrets() {
  let path = String(process.env.SSM_PARAMETER_PATH || '').trim();
  if (!path) {
    console.log('🔑 SSM_PARAMETER_PATH not set - using values from .env only');
    return { loaded: [] };
  }
  if (!path.endsWith('/')) path += '/';

  // Parameter Store region (where the EC2 servers run), NOT the S3 bucket region.
  const region = String(process.env.SSM_REGION || 'eu-central-1').trim();
  const client = new SSMClient({ region });

  const loaded = [];
  try {
    let NextToken;
    do {
      const res = await client.send(
        new GetParametersByPathCommand({
          Path: path,
          WithDecryption: true, // decrypt SecureString values
          Recursive: false,
          NextToken,
        })
      );

      for (const p of res.Parameters || []) {
        const key = p.Name.slice(path.length); // "/sigma/prod/SMTP_PASSWORD" -> "SMTP_PASSWORD"
        if (!key) continue;
        process.env[key] = p.Value; // Parameter Store wins over .env
        loaded.push(key);
      }
      NextToken = res.NextToken;
    } while (NextToken);

    // emailservice reads SMTP_PASS or SMTP_PASSWORD - keep both in sync.
    if (loaded.includes('SMTP_PASSWORD')) process.env.SMTP_PASS = process.env.SMTP_PASSWORD;

    // Only names are logged, never values.
    console.log(`🔑 Loaded ${loaded.length} secret(s) from SSM ${path} (${region}):`, loaded.join(', ') || '(none)');
  } catch (err) {
    // Don't crash the server: fall back to whatever is in .env.
    console.error(
      `❌ Could not load secrets from SSM ${path} (${region}): ${err.name || ''} ${err.message}\n` +
        '   Check the EC2 IAM role has ssm:GetParametersByPath + kms:Decrypt. Falling back to .env values.'
    );
  }

  return { loaded };
}

module.exports = { loadSecrets };
