# 5. Other options considered

General comparison; limits and prices were not checked for these.

| Option | Examples | Why not chosen |
| --- | --- | --- |
| Managed app hosting | Fly.io, Railway, Render | Good and easy, but shows less infrastructure work. The same images can run there. |
| Open-source room actors | Rivet | Newer; more to learn before showing the basics. |
| Hosted messaging | Ably, Pusher, Supabase Realtime | Delivers messages only; ties the app to a vendor. |
| Collaboration toolkit | Liveblocks, Yjs with Hocuspocus | Needed only if several people draw at once; changes the data model. |
| Cloud building blocks | API Gateway, Lambda, DynamoDB | Many moving parts and hard to move to another cloud. |

Open question: will students ever draw or type? If yes, decide on the collaboration model
before stage 1.
