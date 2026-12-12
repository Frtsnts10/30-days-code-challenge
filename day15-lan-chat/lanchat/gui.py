"""CustomTkinter dark-mode chat window."""

import time

import customtkinter as ctk

from .client import ChatClient

BG, PANEL, MINE, THEIRS, ACCENT = "#0f1117", "#171a23", "#2f5fd0", "#232838", "#5b8cff"


class App(ctk.CTk):
    def __init__(self, host, port, nick):
        super().__init__()
        ctk.set_appearance_mode("dark")
        ctk.set_default_color_theme("dark-blue")
        self.title("LAN Chat")
        self.geometry("880x600")
        self.minsize(640, 420)
        self.configure(fg_color=BG)
        self.client = None
        self._build_login(host, port, nick)
        self.protocol("WM_DELETE_WINDOW", self._quit)

    # ---- login ----
    def _build_login(self, host, port, nick):
        self.login = ctk.CTkFrame(self, fg_color=PANEL, corner_radius=16)
        self.login.place(relx=0.5, rely=0.5, anchor="center")
        ctk.CTkLabel(self.login, text="💬 LAN Chat", font=("Segoe UI", 28, "bold")).grid(
            row=0, column=0, columnspan=2, padx=40, pady=(30, 4))
        ctk.CTkLabel(self.login, text="Chat with people on your network", text_color="#8b93a7").grid(
            row=1, column=0, columnspan=2, pady=(0, 20))
        self.e_nick = ctk.CTkEntry(self.login, placeholder_text="Nickname", width=300)
        self.e_host = ctk.CTkEntry(self.login, placeholder_text="Server IP", width=210)
        self.e_port = ctk.CTkEntry(self.login, placeholder_text="Port", width=80)
        self.e_nick.insert(0, nick)
        self.e_host.insert(0, host)
        self.e_port.insert(0, str(port))
        self.e_nick.grid(row=2, column=0, columnspan=2, pady=6, padx=40)
        self.e_host.grid(row=3, column=0, pady=6, padx=(40, 4), sticky="e")
        self.e_port.grid(row=3, column=1, pady=6, padx=(4, 40), sticky="w")
        self.err = ctk.CTkLabel(self.login, text="", text_color="#ff6b6b", wraplength=300)
        self.err.grid(row=4, column=0, columnspan=2)
        self.btn = ctk.CTkButton(self.login, text="Join chat", width=300, command=self._connect)
        self.btn.grid(row=5, column=0, columnspan=2, pady=(6, 30), padx=40)
        for e in (self.e_nick, self.e_host, self.e_port):
            e.bind("<Return>", lambda _e: self._connect())
        self.e_nick.focus()

    def _connect(self):
        try:
            port = int(self.e_port.get())
            if not 1 <= port <= 65535:
                raise ValueError
        except ValueError:
            self.err.configure(text="Port must be a number between 1 and 65535")
            return
        client = ChatClient()
        try:
            client.connect(self.e_host.get().strip() or "127.0.0.1", port, self.e_nick.get())
        except ConnectionError as exc:
            self.err.configure(text=str(exc))
            return
        self.client = client
        self.login.destroy()
        self._build_chat()
        self.after(100, self._poll)

    # ---- chat ----
    def _build_chat(self):
        self.grid_columnconfigure(0, weight=1)
        self.grid_rowconfigure(0, weight=1)
        main = ctk.CTkFrame(self, fg_color="transparent")
        main.grid(row=0, column=0, sticky="nsew", padx=(12, 6), pady=12)
        main.grid_columnconfigure(0, weight=1)
        main.grid_rowconfigure(0, weight=1)
        self.feed = ctk.CTkScrollableFrame(main, fg_color=PANEL, corner_radius=12)
        self.feed.grid(row=0, column=0, sticky="nsew")
        self.feed.grid_columnconfigure(0, weight=1)
        self.row = 0
        bar = ctk.CTkFrame(main, fg_color="transparent")
        bar.grid(row=1, column=0, sticky="ew", pady=(10, 0))
        bar.grid_columnconfigure(0, weight=1)
        self.entry = ctk.CTkEntry(bar, placeholder_text="Type a message and press Enter…", height=40)
        self.entry.grid(row=0, column=0, sticky="ew", padx=(0, 8))
        self.entry.bind("<Return>", lambda _e: self._send())
        ctk.CTkButton(bar, text="Send", width=80, height=40, command=self._send).grid(row=0, column=1)
        side = ctk.CTkFrame(self, fg_color=PANEL, corner_radius=12, width=190)
        side.grid(row=0, column=1, sticky="ns", padx=(6, 12), pady=12)
        side.grid_propagate(False)
        ctk.CTkLabel(side, text="Online", font=("Segoe UI", 14, "bold")).pack(pady=(14, 4))
        self.users = ctk.CTkLabel(side, text="", justify="left", anchor="nw", text_color="#c9d1e6")
        self.users.pack(fill="both", expand=True, padx=14, pady=4)
        self.status = ctk.CTkLabel(side, text=f"You: {self.client.nick}", text_color=ACCENT)
        self.status.pack(pady=12)
        self.entry.focus()

    def _bubble(self, nick, text, ts, mine):
        side = "e" if mine else "w"
        box = ctk.CTkFrame(self.feed, fg_color=MINE if mine else THEIRS, corner_radius=14)
        box.grid(row=self.row, column=0, sticky=side, padx=8, pady=3)
        clock = time.strftime("%H:%M", time.localtime(ts))
        head = clock if mine else f"{nick} · {clock}"
        ctk.CTkLabel(box, text=head, font=("Segoe UI", 10), text_color="#aab4cf").pack(anchor="w", padx=12, pady=(6, 0))
        ctk.CTkLabel(box, text=text, wraplength=420, justify="left", font=("Segoe UI", 13)).pack(anchor="w", padx=12, pady=(0, 8))
        self._scroll()

    def _notice(self, text):
        ctk.CTkLabel(self.feed, text=text, text_color="#7d869c", font=("Segoe UI", 11, "italic")).grid(row=self.row, column=0, pady=4)
        self._scroll()

    def _scroll(self):
        self.row += 1
        self.update_idletasks()
        self.feed._parent_canvas.yview_moveto(1.0)

    def _send(self):
        text = self.entry.get().strip()
        if not text:
            return
        if self.client.send(text):
            self.entry.delete(0, "end")
        else:
            self._notice("Not connected - message not sent")

    def _poll(self):
        while not self.client.events.empty():
            ev = self.client.events.get()
            t = ev["type"]
            if t == "msg":
                self._bubble(ev["nick"], ev["text"], ev.get("ts", time.time()), ev["nick"] == self.client.nick)
            elif t in ("join", "leave"):
                self._notice(f"{ev['nick']} {'joined' if t == 'join' else 'left'}")
                self._set_users(ev["users"])
            elif t == "welcome":
                self._set_users(ev["users"])
                self._notice(f"Welcome, {ev['nick']}!")
            elif t == "error":
                self._notice(f"⚠ {ev.get('text', 'error')}")
            elif t == "disconnected":
                self._notice("⚠ Disconnected from server")
                self.status.configure(text="Offline", text_color="#ff6b6b")
                return
        self.after(100, self._poll)

    def _set_users(self, users):
        self.users.configure(text="\n".join(f"● {u}" for u in users))

    def _quit(self):
        if self.client:
            self.client.close()
        self.destroy()


def run(host, port, nick):
    App(host, port, nick).mainloop()
