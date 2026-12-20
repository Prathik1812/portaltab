# PortalTab (2-Window Edition)

Pure HTML/CSS/JS. Cross-window physics handoff over `BroadcastChannel`.

## Setup
1. Serve or open `index.html` (same origin for both windows, e.g. `npx serve` or the deployed URL).
2. Open it in two browser windows and place them side by side (left/right) with no big gap (≤ 60 px).
3. Drag the ball and flick it toward the glowing edge. Use **Reset / Spawn Ball** if the windows were separated.
3+ windows in a row also work: each window tracks a left and a right neighbour (optional story).

## Screenshots

**Two windows, connected, glowing portal edges**

![Two windows, connected, glowing portal edges](screenshots/1-two-windows-connected.png)

**Ball handed to the neighbour window after a flick**

![Ball handed to the neighbour window after a flick](screenshots/2-after-flick-handoff.png)

**Peer closed: edge back to a solid wall**

![Peer closed: edge back to a solid wall](screenshots/3-peer-closed-solid-wall.png)

Live site: https://portaltab-seven.vercel.app/

## How it works
- `getWindowBounds()` broadcasts `{x, y + chromeOffsetY, width, height}` every 400 ms (heartbeat), on resize, and when the window moves.
- `portals()` finds a right/left neighbour whose edge is within 60 px and whose vertical range overlaps. The glow only covers the overlapping segment.
- A peer unseen for 1.5 s is dropped by `prune()`, so the edge reverts to a solid wall within 2 s. `bye` is sent on `beforeunload`/`pagehide`.

## Q1: what is sent on crossing, and where is y adjusted?
Message: `{ type:'handoff', handoffId (uuid), id (sender), to (peer id), side, ball:{ x, y, vx, vy, speed, angle } }`.
In `handoff()` the ball goes to shared screen space and back into the peer's space:
`gy = me.y + ball.y` and `localY = gy - c.b.y`. `me.y` and `c.b.y` already include each window's chrome offset (`screenY + outerHeight - innerHeight`), so if Window B sits lower, its `y` is larger and the ball lands at the same screen height. `x` is mapped the same way (`gx - c.b.x`) and clamped to the peer's edge.

## Q2: the frame the ball hits the portal edge
In `step()`: moving right, `P.right` exists, the ball's global y is inside the overlap (`inRange`), and `ball.x >= W` becomes true. In that frame `handoff('right', P)` runs and `ball.active = false` is set before the function returns. From the next frame on, `step()` skips all movement and edge logic for an inactive ball, so a second message cannot be sent. The receiver also ignores any `handoffId` already in `seenHandoffs` and any message whose `to` is not its own id, so a duplicate cannot spawn a second ball. While the ball straddles the edge (`ball.x + R > W`), `sendGhost()` lets the neighbour draw a translucent echo so the crossing looks continuous.

## Testing
Tested in Chromium (Playwright): peer discovery, a real mouse flick, handoff in both directions with a vertical offset between windows, a 3-window chain, simultaneous startup (5 of 5 trials gave exactly one ball), and the heartbeat timeout after closing a window (about 1.4 s). No console errors.

## Setup tips
- Place the two windows edge to edge. The portal activates when the edges are within 60 px of each other.
- Keep both windows visible (not minimized), since browsers slow down timers in hidden windows.
- If the ball is ever left in a window you closed, press **Reset / Spawn Ball**.
