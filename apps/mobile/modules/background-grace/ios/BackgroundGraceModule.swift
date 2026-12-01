import ExpoModulesCore
import UIKit

// All accesses to `tasks` and `nextID` are serialized on the main queue.
public final class BackgroundGraceModule: Module, @unchecked Sendable {
  private var tasks: [Int: UIBackgroundTaskIdentifier] = [:]
  private var nextID = 1

  public func definition() -> ModuleDefinition {
    Name("BackgroundGrace")
    Events("onExpire")
    OnDestroy {
      self.finishAll()
    }

    AsyncFunction("begin") { (name: String, promise: Promise) in
      DispatchQueue.main.async {
        let id = self.nextID
        self.nextID += 1

        let task = UIApplication.shared.beginBackgroundTask(withName: name) {
          DispatchQueue.main.async {
            self.expire(id)
          }
        }
        guard task != .invalid else {
          promise.resolve(0)
          return
        }
        self.tasks[id] = task
        promise.resolve(id)
      }
    }

    AsyncFunction("end") { (id: Int) in
      self.finish(id)
    }
  }

  private func expire(_ id: Int) {
    guard let task = tasks.removeValue(forKey: id) else {
      return
    }

    sendEvent("onExpire", ["id": id])
    UIApplication.shared.endBackgroundTask(task)
  }

  private func finish(_ id: Int) {
    DispatchQueue.main.async {
      guard let task = self.tasks.removeValue(forKey: id) else { return }
      UIApplication.shared.endBackgroundTask(task)
    }
  }

  private func finishAll() {
    DispatchQueue.main.async {
      let activeTasks = Array(self.tasks.values)
      self.tasks.removeAll()
      for task in activeTasks {
        UIApplication.shared.endBackgroundTask(task)
      }
    }
  }
}
