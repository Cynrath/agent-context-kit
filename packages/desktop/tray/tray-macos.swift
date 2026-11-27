import AppKit
import Foundation
import Darwin

// ACKit Desktop tray (macOS). Adapted from the reviewed
// `chatgpt-local-mcp` `control/tray-macos.swift` (MIT, Eduard Ruzga and
// Desktop Commander Contributors) for the offline ACKit managed profile:
// ACKit brand/actions, no tunnel or web-panel items.

let catalogPath=ProcessInfo.processInfo.environment["ACKIT_DESKTOP_UI_CATALOG"] ?? ""
let catalog=(try? JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:catalogPath)))) as? [String:Any] ?? [:]
let lang=ProcessInfo.processInfo.environment["ACKIT_DESKTOP_UI_LANGUAGE"] ?? "en"
let dictionaries=catalog["strings"] as? [String:[String:String]] ?? [:]
let strings=dictionaries[lang] ?? dictionaries["en"] ?? [:]
func tr(_ key:String)->String {strings[key] ?? key}

final class Tray: NSObject {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let menu = NSMenu()
    let state = NSMenuItem(title: "ACKit: "+tr("Kapalı"), action: nil, keyEquivalent: "")
    var actions = [String:NSMenuItem]()
    let pid: Int32
    let file: String
    var timer: Timer?
    init(pid: Int32, file: String) {
        self.pid=pid; self.file=file
        super.init()
        menu.autoenablesItems=false
        state.isEnabled=false;menu.addItem(state)
        menu.addItem(.separator())
        for (label,action) in [(tr("Ayarlar"),"open"),(tr("Başlat"),"start"),(tr("Durdur"),"stop"),(tr("Yeniden başlat"),"restart"),(tr("Bekleyen onaylar"),"approvals"),(tr("İzinler"),"permissions"),(tr("Denetim kayıtları"),"audit"),(tr("Oturum açıldığında başlat"),"autostart"),(tr("Güncelle"),"update"),(tr("Otomatik güncelle (boştayken)"),"auto-update"),(tr("Tamamen çık"),"quit")] {
            let m=NSMenuItem(title:label,action:#selector(clicked(_:)),keyEquivalent:"")
            m.target=self;m.representedObject=action;menu.addItem(m);actions[action]=m
        }
        item.button?.title="ACKit";item.menu=menu
        timer=Timer.scheduledTimer(withTimeInterval:1,repeats:true){[weak self] _ in self?.refresh()}
        refresh()
    }
    @objc func clicked(_ sender:NSMenuItem){if let a=sender.representedObject as? String {print(a);fflush(stdout)}}
    func refresh(){
        if kill(pid,0) != 0 && errno == ESRCH {NSApp.terminate(nil);return}
        guard let data=FileManager.default.contents(atPath:file),let s=(try? JSONSerialization.jsonObject(with:data)) as? [String:Any] else{return}
        let running=s["running"] as? Bool ?? false,ready=s["ready"] as? Bool ?? false,busy=s["busy"] as? Bool ?? false
        state.title="ACKit: "+(ready ? tr("Hazır"):running ? tr("Başlatılıyor"):tr("Kapalı"))
        item.button?.title=ready ? "ACKit •":"ACKit"
        actions["start"]?.isEnabled = !running && !busy
        actions["stop"]?.isEnabled = running && !busy
        actions["restart"]?.isEnabled = !busy && (s["canRestart"] as? Bool ?? false)
        actions["update"]?.isEnabled = !busy && (s["pending"] as? Int ?? 0) == 0
        actions["auto-update"]?.state=(s["updateEnabled"] as? Bool ?? false) ? .on : .off
        actions["autostart"]?.state=(s["autostart"] as? Bool ?? false) ? .on : .off
        actions["approvals"]?.title=tr("Bekleyen onaylar")+" (\(s["pending"] as? Int ?? 0))"
    }
}
guard CommandLine.arguments.count==3,let pid=Int32(CommandLine.arguments[1]) else {exit(2)}
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
let tray=Tray(pid:pid,file:CommandLine.arguments[2])
print("ready");fflush(stdout)
withExtendedLifetime(tray){app.run()}
