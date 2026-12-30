'use client';

import Link from 'next/link';
import { CodeBlock } from '@/components/CodeBlock';
import { PageContainer } from '@/components/PageContainer';
import { PageHeader } from '@/components/PageHeader';
import { RequireAuth } from '@/components/RequireAuth';
import { apiBaseClient } from '@/lib/http';

const LEVELS = [
  {
    level: 'operator',
    who: 'Test team',
    can: 'Check instances, resources and Amplify branches, read logs, wake, redeploy or pause an instance, start or stop a resource.',
  },
  {
    level: 'admin',
    who: 'Developers who need it',
    can: 'Everything above, plus create, configure, expose and remove resources, edit env vars and read secrets.',
  },
];

function agentPrompt(apiUrl: string) {
  return `Previa runs the preview environments for our tasks.
API: ${apiUrl}
Key: read it from the PREVIA_API_KEY environment variable. Never print it, commit it or put it in a report.

Before testing a task, read the operating guide and follow it:
curl -fsS -H "X-Previa-Api-Key: $PREVIA_API_KEY" "${apiUrl}/setup/agent-guide"

- If the instance is paused, bring it up and wait until it is ready.
- If it is in error, do not redeploy. Put the deploy error and the relevant log lines in the report.
- If the task has an Amplify branch, report whether its last deploy failed.`;
}

export default function SetupAgentsPage() {
  const apiUrl = apiBaseClient();
  return (
    <RequireAuth>
      <PageContainer>
        <PageHeader
          title="Agents"
          subtitle="Let a test or dev agent check previews and bring them up through the API."
        />
        <div className="card space-y-6 p-5">
          <section>
            <h2 className="text-sm font-medium text-[#e8eaed]">1. Generate a key</h2>
            <p className="mt-1 text-sm text-[#b8bcc4]">
              An admin creates it in{' '}
              <Link className="link-muted" href="/settings">
                Settings → API keys
              </Link>
              . Use one key per agent or team.
            </p>
            <ul className="mt-3 space-y-2 text-sm text-[#b8bcc4]">
              {LEVELS.map((l) => (
                <li key={l.level}>
                  <span className="font-mono text-[#e8eaed]">{l.level}</span> ({l.who}): {l.can}
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="text-sm font-medium text-[#e8eaed]">2. Give the agent the key</h2>
            <p className="mb-3 mt-1 text-sm text-[#b8bcc4]">
              Set it as an environment variable or secret, not in the prompt.
            </p>
            <CodeBlock
              title="Environment"
              content={`export PREVIA_API_URL="${apiUrl}"\nexport PREVIA_API_KEY="…"`}
            />
          </section>
          <section>
            <h2 className="mb-3 text-sm font-medium text-[#e8eaed]">
              3. Add these instructions to the agent
            </h2>
            <CodeBlock title="Agent instructions" content={agentPrompt(apiUrl)} />
            <p className="mt-3 text-xs text-[#8b919a]">
              The full guide is docs/agents.md in the Previa repository. The API serves the same file.
            </p>
          </section>
        </div>
      </PageContainer>
    </RequireAuth>
  );
}
