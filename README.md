# animus-subject-wrike

Wrike task subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-wrike --signature-policy strict
```

## Configuration

Required environment:

- `WRIKE_ACCESS_TOKEN` (`WRIKE_TOKEN` is accepted as an alias)

Optional environment:

- `WRIKE_BASE_URL` defaults to `https://www.wrike.com/api/v4`.
- `WRIKE_FOLDER_ID` scopes list calls and is required for create calls unless
  `custom.folder_id` is provided.
- `WRIKE_SPACE_ID` scopes list calls when no folder id is set.
- `WRIKE_QUERY` applies a title contains filter.
- `WRIKE_READY_CUSTOM_STATUS_ID`, `WRIKE_IN_PROGRESS_CUSTOM_STATUS_ID`,
  `WRIKE_BLOCKED_CUSTOM_STATUS_ID`, `WRIKE_DONE_CUSTOM_STATUS_ID`, and
  `WRIKE_CANCELLED_CUSTOM_STATUS_ID` map Wrike custom statuses to Animus
  statuses.

## Subject Kind

This plugin serves `wrike.task` subjects. Subject ids are shaped as:

```text
wrike.task:IEABCD123K5ABCDE
```

The plugin reads and writes Wrike task title, description, status/custom status,
importance, responsibles, dates, and comments. Folder ids are exposed as labels,
and raw Wrike metadata is preserved in `custom`.
