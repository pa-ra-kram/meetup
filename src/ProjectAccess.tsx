import React from 'react';
export function ProjectAccess({
  owner,
  moving,
  form,
  editField,
  permissions,
  macProject,
  macFolder,
}: {
  owner: boolean;
  moving: boolean;
  form: Record<string, any>;
  editField: (key: string, value: any) => void;
  permissions: Record<string, string>;
  macProject: boolean;
  macFolder?: { write: boolean; trusted?: boolean; milestones?: string };
}) {
  return (
    <>
      <label className="field">
        Project permission
        <select value={form.permission || ''} onChange={(e) => editField('permission', e.target.value)}>
          {!form.permission && (
            <option value="">Ask each turn ({form.write ? 'review changes' : 'read only'})</option>
          )}
          {Object.entries(permissions)
            .filter(
              ([value]) =>
                !macProject ||
                value === 'read' ||
                (value === 'review' && macFolder?.write) ||
                (value === 'trusted' && macFolder?.trusted),
            )
            .map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
        </select>
      </label>
      <p>
        {form.permission === 'trusted'
          ? 'Build can apply local edits automatically. Meetup saves a checkpoint for undo and keeps conflicting changes for review.'
          : form.permission === 'review'
            ? 'Build prepares a diff. You choose which proposals to apply.'
            : form.permission === 'read'
              ? 'Participants can inspect files and request approved FreeCAD and Google Docs reads when enabled. Build and other MCP requests are disabled.'
              : 'Choose a permission to stop confirming workspace access each turn.'}
      </p>
      {form.permission && form.root && (
        <p>
          Saving allows addressed participants to inspect a temporary copy of eligible project text files in
          Plan and Build across all chats in this project. This can share sensitive data with providers. Only
          select a folder you trust.
        </p>
      )}
      <p>
        Manual modes stay selected per chat in this browser. For ambiguous requests, Auto can use an
        additional call to the first recipient to choose a mode. MCP calls and subagents require approval.
      </p>
      {moving && <p className="warning">
        A different folder starts with a separate project brief. Save it first, then review its command and Git permissions.
      </p>}
      {owner && !moving && form.root && ['review','trusted'].includes(form.permission) && (!macProject||macFolder?.trusted) && (
        <label className="toggle"><input type="checkbox" checked={!!form.console} onChange={e=>editField('console',e.target.checked)} />
        Allow owner-approved commands in temporary copies. Output is saved to chat. Scripts can run project code.
        </label>
      )}
      {owner && !moving && macProject && macFolder?.milestones && form.permission === 'trusted' && (
        <label className="toggle">
          <input
            type="checkbox"
            checked={form.milestones === macFolder.milestones}
            onChange={(e) => editField('milestones', e.target.checked ? macFolder.milestones : '')}
          />
          {macFolder.milestones === 'commit'
            ? 'Commit verified automatic edits on the pinned local branch.'
            : 'Commit and push verified automatic edits to the pinned branch. This may deploy your changes.'}
        </label>
      )}
      {macProject && macFolder?.write && !macFolder.trusted && (
        <p>For trusted development, enable trust for this share on the Mac first.</p>
      )}
      {form.permission !== 'read' && form.permission && (
        <label className="toggle">
          <input
            type="checkbox"
            disabled={macProject && form.permission === 'trusted'}
            checked={(macProject && form.permission === 'trusted') || !!form.autoCheck}
            onChange={(e) => editField('autoCheck', e.target.checked)}
          />
          Run npm tests and build automatically. Require both to pass before applying edits. Check output
          joins the chat.
        </label>
      )}
      {form.permission !== 'read' && (form.autoCheck || (macProject && form.permission === 'trusted')) && (
        <label className="toggle">
          <input
            type="checkbox"
            checked={!!form.autoRepair}
            onChange={(e) => editField('autoRepair', e.target.checked)}
          />
          Allow one check repair and one revision for reviewer findings. Each revision runs checks again and
          uses extra quota.
        </label>
      )}
    </>
  );
}
