package com.legalai.lawyerpro.main;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

public final class OfficeNoticeWorker extends Worker {
    public OfficeNoticeWorker(@NonNull Context context, @NonNull WorkerParameters parameters) { super(context, parameters); }
    @NonNull @Override public Result doWork() {
        if (OfficeNoticeFeed.allowed(getApplicationContext())) OfficeNoticeFeed.fetch(getApplicationContext(), true);
        // An unavailable hub is not a notification. The next periodic run will try again.
        return Result.success();
    }
}
