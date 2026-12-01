"""Two real browsers play an online room against the local server (npm start).
Checks: create, join by link, add bot, deal, synced turns, chat, reconnect after refresh, game end."""
import asyncio, sys, time
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8888"
STATE = "V&&[V.phase.kind,V.phase.actor===me.id,(V.phase.eligible||[]).includes(me.id)&&!V.phase.passed.includes(me.id),V.round,V.players.find(p=>p.id===me.id)?.cards.some(c=>c.alive)]"


async def act(pg):
    """Take whatever decision this player owes: simple, legal choices."""
    s = await pg.evaluate(STATE)
    if not s:
        return None
    kind, mine, respond, rnd, alive = s
    if kind == "turn" and mine:
        coins = await pg.evaluate("V.players.find(p=>p.id===me.id).coins")
        if coins >= 7:
            await pg.click("[data-action=coup]")
            t = await pg.query_selector("[data-target]")
            if t:
                await t.click()
        else:
            await pg.click("[data-action=income]")
    elif respond and await pg.query_selector("#pass"):
        await pg.click("#pass")
    elif respond and await pg.query_selector("#plan-accept"):
        await pg.click("#plan-accept")
    elif kind == "lose" and mine:
        await pg.click(".css-hand-card.can-reveal")
    elif kind == "prove" and mine:
        await pg.click("#prove-card" if await pg.query_selector("#prove-card") else "#concede")
    elif kind == "exchange" and mine:
        for el in (await pg.query_selector_all("[data-select]"))[:2]:
            await el.click()
    return s


async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        host_ctx, guest_ctx = await b.new_context(viewport={"width": 1280, "height": 800}), await b.new_context(viewport={"width": 390, "height": 844})
        host, guest = await host_ctx.new_page(), await guest_ctx.new_page()
        errs = []
        for pg, who in [(host, "host"), (guest, "guest")]:
            pg.on("pageerror", lambda e, w=who: errs.append(f"{w}: {e}"))

        await host.goto(URL); await host.wait_for_timeout(500)
        await host.click("#friends"); await host.fill("#player-name", "Joshua"); await host.click("#create")
        await host.wait_for_function("V&&V.phase.kind==='lobby'", timeout=8000)
        code = await host.evaluate("room")
        print("room created:", code)

        await guest.goto(f"{URL}/#{code}"); await guest.wait_for_timeout(600)
        print("invite link pre-fills code:", await guest.input_value("#room-input") == code)
        await guest.fill("#player-name", "Yasmine"); await guest.click("#join")
        await guest.wait_for_function("V&&V.players.length===2", timeout=8000)
        await host.wait_for_function("V.players.length===2", timeout=5000)
        print("guest seated; host sees", await host.evaluate("V.players.map(p=>p.name).join(', ')"))
        print("guest is guest:", await guest.evaluate("mode") == "guest", "| host is host:", await host.evaluate("mode") == "host")

        await host.click("#add-bot"); await host.wait_for_function("V.players.length===3", timeout=5000)
        await host.click("#deal"); await host.wait_for_function("V.phase.kind!=='lobby'", timeout=5000)
        await guest.wait_for_function("V.phase.kind!=='lobby'", timeout=5000)
        print("dealt; players:", await guest.evaluate("V.players.map(p=>p.name+(p.bot?'(bot)':'')).join(', ')"))
        hidden = await guest.evaluate("V.players.filter(p=>p.id!==me.id).every(p=>p.cards.every(c=>!c.alive||c.role===null))")
        print("guest can't see others' hidden cards:", hidden)

        # chat
        await guest.click("#history"); await guest.fill("#chat-text", "I am definitely the Duke"); await guest.press("#chat-text", "Enter")
        await host.wait_for_function("V.log.some(l=>l.text.includes('definitely the Duke'))", timeout=5000)
        print("chat reached host: True"); await guest.keyboard.press("Escape")

        start = time.time(); reconnected = False; turns_seen = set()
        while time.time() - start < 150:
            for pg in (host, guest):
                try:
                    s = await act(pg)
                except Exception:
                    s = None
                if s:
                    turns_seen.add(s[3])
            # refresh the guest mid-game and make sure it rejoins its seat
            if not reconnected and len(turns_seen) >= 4:
                await guest.reload(); await guest.wait_for_timeout(400)
                if await guest.query_selector("#resume"):
                    await guest.click("#resume")
                await guest.wait_for_function("V&&V.phase.kind!=='lobby'", timeout=8000)
                online = await host.evaluate("V.players.find(p=>p.name==='Yasmine').online")
                print("guest refreshed and rejoined; host sees guest online:", online)
                reconnected = True
            over = await host.evaluate("V.phase.kind==='over'")
            if over:
                break
            await host.wait_for_timeout(150)
        h_round, g_round = await host.evaluate("V.round"), await guest.evaluate("V.round")
        print("game finished:", await host.evaluate("V.phase.kind==='over'"), "| winner:", await host.evaluate("nameOf(V.winner)"), "| turns:", h_round)
        print("both browsers agree on turn and log:", h_round == g_round and await host.evaluate("V.log.at(-1).id") == await guest.evaluate("V.log.at(-1).id"))

        await host.click("#again"); await host.wait_for_function("V.phase.kind==='lobby'", timeout=5000)
        await guest.wait_for_function("V.phase.kind==='lobby'", timeout=5000)
        print("rematch returns both to the lobby:", True)
        print("page errors:", errs or "none")
        await b.close()

asyncio.run(main())
