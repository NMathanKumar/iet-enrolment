# Keep the technical design up to date

The page of this service in Confluence has two parts:

- `design/overview.md`: you write it. It says what a script can not build from the code.
- `design/technical-design.md`: `npm run td` builds it. Never edit it.

Do the three steps in this order, before the other work of this chat.

## 1. Look at what changed

The file `.kiro/technical-design-changed` has the commit before the last pull of `develop`. Read what changed
since then: `git diff <that commit> HEAD -- src infra shared contracts`. If the file is empty or not there, the
user asked you to do this by hand: compare the overview with the code as it is now.

## 2. Update the overview

Change `design/overview.md` only when the changes make it wrong or incomplete. A change of a table, a route or an
AWS resource does not need it: the script has them.

- Keep its three sections: Overview, How a test is bought, Connections to other services.
- For the connections, read the other repositories when their folders are next to this one: `../iet-shared-service`,
  `../iet-cdk`, the repositories of the portal. If a folder is not there, keep what the overview says about that
  service. Do not guess.
- Write only what the code shows. Use short sentences and simple English. No secrets, no personal data.
- If names or contracts do not match between two repositories, do not write it into the overview. Tell the user.

If you changed the file on `develop`, tell the user: the change is not committed, and it needs a merge request.

## 3. Publish to Confluence

Use the tools of the Atlassian MCP server.

1. Read the page with the id `5324996939` on `idpchange.atlassian.net` (space IT Design). Its title must be
   `iet-enrolment-ms`. If the title is different, change nothing and tell the user.
2. The body of the page is `design/overview.md` and then `design/technical-design.md`. Leave out the first comment
   line and the `# iet-enrolment-ms` heading of both files: the page has its own title.
3. If the page already has this body, do not update it: every developer has this hook, and the page needs only one
   new version. If it differs, replace the body. Keep the title of the page. Change no other page.
4. Delete the file `.kiro/technical-design-changed`. Do it only when the page has the body of step 2.
5. Tell the user in two lines: what you changed in the overview, and what you did with the page.
