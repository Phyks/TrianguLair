import ExpoModulesCore
import UIKit

public final class BackgroundGraceModule: Module {
  private let lock = NSLock()
  private var tasks: [Int: UIBackgroundTaskIdentifier] = [:]
  private var expired: Set<Int> = []
  private var nextID = 1

  public func definition() -> ModuleDefinition {
    Name("BackgroundGrace")
    Events("onExpire")

    AsyncFunction("begin") { (name: String, promise: Promise) in
      DispatchQueue.main.async {
        self.lock.lock()
        let id = self.nextID
        self.nextID += 1
        self.lock.unlock()

        let task = UIApplication.shared.beginBackgroundTask(withName: name) {
          self.expire(id)
        }
        guard task != .invalid else {
          promise.resolve(0)
          return
        }
        self.lock.lock()
        self.tasks[id] = task
        self.lock.unlock()
        promise.resolve(id)
      }
    }

    AsyncFunction("end") { (id: Int) in
      self.finish(id)
    }
  }

  private func expire(_ id: Int) {
    lock.lock()
    guard let task = tasks.removeValue(forKey: id) else {
      lock.unlock()
      return
    }
    expired.insert(id)
    lock.unlock()

    UIApplication.shared.endBackgroundTask(task)
    sendEvent("onExpire", ["id": id])
  }

  private func finish(_ id: Int) {
    lock.lock()
    let task = tasks.removeValue(forKey: id)
    expired.remove(id)
    lock.unlock()
    guard let task else { return }
    DispatchQueue.main.async {
      UIApplication.shared.endBackgroundTask(task)
    }
  }
}
