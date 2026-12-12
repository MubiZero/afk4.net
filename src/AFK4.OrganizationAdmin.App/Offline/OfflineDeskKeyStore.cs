namespace AFK4.OrganizationAdmin.App.Offline;

/// <summary>
/// Ключ этого ПК, который можно заменить на ходу. Создаётся при первом обращении, а не на старте: Панели
/// без связи он нужен не каждый день, и окно не должно ждать DPAPI. <see cref="Rotate"/> выпускает новый
/// ключ, когда сервер отозвал прежний.
/// </summary>
public sealed class OfflineDeskKeyStore(string path)
{
    private readonly object syncRoot = new();
    private OfflineDeskKey? current;

    public OfflineDeskKey Current
    {
        get
        {
            lock (syncRoot)
            {
                return current ??= OfflineDeskKey.LoadOrCreate(path);
            }
        }
    }

    /// <summary>
    /// Прежний ключ не освобождаем: подпись, начатая им в этот момент, не должна упасть. Он остаётся
    /// только в памяти до сборки мусора.
    /// </summary>
    public OfflineDeskKey Rotate()
    {
        lock (syncRoot)
        {
            return current = OfflineDeskKey.Create(path);
        }
    }
}
